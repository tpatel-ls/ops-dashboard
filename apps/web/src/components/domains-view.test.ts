// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain } from '@ops-dashboard/core';
import { createDomain } from '@/lib/domains';

const mocks = vi.hoisted(() => ({
  domains: [] as Partial<Domain>[],
  counts: new Map<string, { projects: number; tasks: number }>(),
  archiveDomain: vi.fn(),
  updateDomain: vi.fn(async () => {}),
}));
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () => ({ domains: mocks.domains, counts: mocks.counts }),
}));
vi.mock('@/lib/domains', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/domains')>()),
  archiveDomain: mocks.archiveDomain,
  updateDomain: mocks.updateDomain,
}));

const { DomainForm, DomainsView } = await import('./domains-view');

afterEach(() => {
  cleanup();
  mocks.domains = [];
  mocks.counts = new Map();
  mocks.archiveDomain.mockClear();
});

describe('DomainForm', () => {
  it('reports a rejected save and keeps the details', async () => {
    // The name limit is 200 characters, so createDomain rejects this one.
    const onSave = vi.fn(async (name: string, color: string) => {
      await createDomain({ name, color });
    });
    render(createElement(DomainForm, { onSave, onCancel: () => {} }));
    const name = 'x'.repeat(201);
    fireEvent.change(screen.getByLabelText('Domain name'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this domain. Your changes are still here. Domain name must contain at most 200 characters.',
    );
    expect(onSave).toHaveBeenCalledOnce();
    expect((screen.getByLabelText('Domain name') as HTMLInputElement).value).toBe(name);
  });
});

describe('DomainForm color picker', () => {
  it('marks which color swatch is selected, not just with a ring', () => {
    render(createElement(DomainForm, { onSave: async () => {}, onCancel: () => {} }));
    const group = screen.getByRole('group', { name: 'Domain color' });
    const swatches = Array.from(group.querySelectorAll('button'));
    const pressed = () => swatches.filter((b) => b.getAttribute('aria-pressed') === 'true');

    expect(pressed()).toHaveLength(1);
    const other = swatches.find((b) => b.getAttribute('aria-pressed') === 'false')!;
    fireEvent.click(other);

    expect(pressed()).toEqual([other]);
  });
});

describe('DomainsView', () => {
  it('reports whether the archived domains are shown', () => {
    mocks.domains = [{ id: 'd1', name: 'Old lane', color: '#888888', archivedAt: '2026-11-01' }];
    render(createElement(DomainsView));

    const toggle = screen.getByRole('button', { name: '1 archived' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Old lane')).toBeTruthy();
  });

  it('archives a domain only on a second activation', () => {
    mocks.domains = [{ id: 'd1', name: 'Health', color: '#888888' }];
    render(createElement(DomainsView));

    const button = screen.getByRole('button', { name: 'Archive Health' });
    fireEvent.click(button);
    expect(mocks.archiveDomain).not.toHaveBeenCalled();

    fireEvent.blur(button);
    fireEvent.click(button);
    expect(mocks.archiveDomain).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Archive Health. Activate again to confirm' }),
    );
    expect(mocks.archiveDomain).toHaveBeenCalledWith('d1');
  });
});

describe('DomainsView edit focus', () => {
  it('returns focus to the Edit button when the edit form is cancelled', () => {
    mocks.domains = [{ id: 'd1', name: 'Health', color: '#888888' }];
    render(createElement(DomainsView));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Health' }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit Health' }));
  });
});

describe('DomainsView edits', () => {
  it('saves only the edited field, keeping a rename that synced in meanwhile', async () => {
    mocks.domains = [{ id: 'd1', name: 'Health', color: '#888888', description: 'Body' }];
    const view = render(createElement(DomainsView));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Health' }));
    mocks.domains = [{ id: 'd1', name: 'Fitness', color: '#888888', description: 'Body' }];
    view.rerender(createElement(DomainsView));

    fireEvent.click(screen.getByRole('button', { name: 'Select Teal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Edit Fitness' })).toBeTruthy();
    expect(mocks.updateDomain.mock.calls).toEqual([['d1', { color: 'oklch(0.7 0.18 175)' }]]);
  });
});

describe('DomainsView archive failure', () => {
  it('reports an archive that fails instead of doing nothing', async () => {
    mocks.domains = [{ id: 'd1', name: 'Health', color: '#888888' }];
    mocks.archiveDomain.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(DomainsView));
    fireEvent.click(screen.getByRole('button', { name: 'Archive Health' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Archive Health. Activate again to confirm' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not archive this domain. Database closed',
    );
  });
});

describe('DomainsView counts', () => {
  it("spells out each domain's project and open task counts", () => {
    mocks.domains = [{ id: 'd1', name: 'Atlas', color: '#000000' }];
    mocks.counts = new Map([['d1', { projects: 1, tasks: 3 }]]);
    render(createElement(DomainsView));

    expect(screen.getByText('1 project')).toBeTruthy();
    expect(screen.getByText('3 open tasks')).toBeTruthy();
  });
});

describe('DomainsView create form', () => {
  it('reports whether it is open and returns focus to its button when cancelled', () => {
    render(createElement(DomainsView));
    const add = screen.getByRole('button', { name: 'New domain' });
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
