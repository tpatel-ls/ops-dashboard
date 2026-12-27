// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Organization } from '@ops-dashboard/core';

const archiveOrganization = vi.fn(async () => {});
const updateOrganization = vi.fn(async () => {});
vi.mock('@/lib/organizations', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/organizations')>()),
  archiveOrganization,
  updateOrganization,
}));

const { createOrganization, nextOrgColor } = await import('@/lib/organizations');
const { OrgForm, OrgRow } = await import('./organizations-manager');

afterEach(() => {
  cleanup();
  archiveOrganization.mockClear();
});

describe('OrgForm', () => {
  it('reports a rejected save and keeps the details', async () => {
    // The name limit is 200 characters, so createOrganization rejects this one.
    const onSave = vi.fn(async (name: string, color: string) => {
      await createOrganization({ name, color });
    });
    render(createElement(OrgForm, { onSave, onCancel: () => {} }));
    const name = 'x'.repeat(201);
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save this organization. Your changes are still here. Organization name must contain at most 200 characters.',
    );
    expect(onSave).toHaveBeenCalledOnce();
    expect((screen.getByLabelText('Organization name') as HTMLInputElement).value).toBe(name);
  });

  it('preselects the color it is given for a new organization', async () => {
    const onSave = vi.fn(async () => {});
    render(createElement(OrgForm, { defaultColor: nextOrgColor(1), onSave, onCancel: () => {} }));
    expect(screen.getByRole('group', { name: 'Organization color' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Select Sage' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(screen.getByRole('button', { name: 'Select Indigo' }).getAttribute('aria-pressed')).toBe(
      'false',
    );

    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Beta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledWith('Beta', nextOrgColor(1)));
  });
});

describe('OrgRow', () => {
  it('saves only the edited field, keeping a rename that synced in meanwhile', async () => {
    const org = { id: 'org-1', name: 'Acme', color: '#f00', order: 1 } as Organization;
    const view = render(createElement(OrgRow, { org, projectCount: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    view.rerender(createElement(OrgRow, { org: { ...org, name: 'Acme Labs' }, projectCount: 0 }));

    fireEvent.click(screen.getByRole('button', { name: 'Select Sage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('button', { name: 'Rename Acme Labs' })).toBeTruthy();
    expect(updateOrganization.mock.calls).toEqual([['org-1', { color: 'oklch(0.7 0.16 150)' }]]);
  });

  it('archives an organization only on a second activation', () => {
    const org = { id: 'org-1', name: 'Acme', color: '#f00', order: 1 } as Organization;
    render(createElement(OrgRow, { org, projectCount: 2 }));

    const button = screen.getByRole('button', { name: 'Archive Acme' });
    fireEvent.click(button);
    expect(archiveOrganization).not.toHaveBeenCalled();

    fireEvent.blur(button);
    fireEvent.click(button);
    expect(archiveOrganization).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole('button', { name: 'Archive Acme. Activate again to confirm' }),
    );
    expect(archiveOrganization).toHaveBeenCalledWith('org-1');
  });
});

describe('OrgRow rename focus', () => {
  it('returns focus to the Rename button when the rename form is cancelled', () => {
    const org = { id: 'org-1', name: 'Acme', color: '#f00', order: 1 } as Organization;
    render(createElement(OrgRow, { org, projectCount: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename Acme' }));
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    cancel.focus();
    fireEvent.click(cancel);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename Acme' }));
  });
});

describe('OrgRow archive failure', () => {
  it('reports an archive that fails instead of doing nothing', async () => {
    archiveOrganization.mockRejectedValueOnce(new Error('Database closed'));
    const org = { id: 'org-1', name: 'Acme', color: '#f00', order: 1 } as Organization;
    render(createElement(OrgRow, { org, projectCount: 2 }));
    fireEvent.click(screen.getByRole('button', { name: 'Archive Acme' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Archive Acme. Activate again to confirm' }),
    );

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not archive this organization. Database closed',
    );
  });
});
