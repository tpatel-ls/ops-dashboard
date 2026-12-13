// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const syncLsgLaunchPlan = vi.fn();
vi.mock('@/lib/lsg-work-setup', () => ({ syncLsgLaunchPlan }));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

const { PowerDialerCommandCenter } = await import('./power-dialer-command-center');

afterEach(() => {
  cleanup();
  syncLsgLaunchPlan.mockReset();
});

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('PowerDialerCommandCenter launch plan sync', () => {
  it('stays busy until the import settles and ignores a second click meanwhile', async () => {
    const pending = deferred();
    syncLsgLaunchPlan.mockReturnValue(pending.promise);
    render(createElement(PowerDialerCommandCenter));

    fireEvent.click(screen.getByRole('button', { name: 'Sync launch plan' }));
    const busy = await screen.findByRole('button', { name: 'Syncing' });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    expect(syncLsgLaunchPlan).toHaveBeenCalledTimes(1);

    await act(async () => pending.resolve());
    expect(await screen.findByRole('button', { name: 'Sync launch plan' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says when the launch plan has synced', async () => {
    syncLsgLaunchPlan.mockResolvedValue(undefined);
    render(createElement(PowerDialerCommandCenter));
    expect(screen.getByRole('status').textContent).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Sync launch plan' }));

    await screen.findByRole('button', { name: 'Sync launch plan' });
    expect(screen.getByRole('status').textContent).toBe('Launch plan synced.');
  });

  it('reports a failed import instead of leaving an unhandled rejection', async () => {
    syncLsgLaunchPlan.mockRejectedValue(new Error('Project name must be 200 characters or fewer.'));
    render(createElement(PowerDialerCommandCenter));

    fireEvent.click(screen.getByRole('button', { name: 'Sync launch plan' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not finish syncing the launch plan. Try again.',
    );
    expect(await screen.findByRole('button', { name: 'Sync launch plan' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('PowerDialerCommandCenter capability cards', () => {
  // A capability card shows its task count but no percentage, so its bar was
  // the only place progress appeared, and a screen reader got nothing from it.
  it('exposes each capability bar as a named progressbar', () => {
    render(createElement(PowerDialerCommandCenter));

    const bars = screen.getAllByRole('progressbar');
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars) {
      expect(bar.getAttribute('aria-label')).toMatch(/ tasks done$/);
      expect(bar.getAttribute('aria-valuenow')).toBe('0');
    }
  });
});

describe('PowerDialerCommandCenter before the launch tasks load', () => {
  it('does not report an empty launch or a missing project', () => {
    render(createElement(PowerDialerCommandCenter));

    expect(screen.getByText('Loading launch plan')).toBeTruthy();
    expect(screen.queryByText('Ready to create project')).toBeNull();
    expect(screen.queryByText('No scheduled launch work yet.')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
  });
});
