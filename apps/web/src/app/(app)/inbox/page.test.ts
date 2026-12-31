// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Capture } from '@ops-dashboard/core';

let captures: Partial<Capture>[] = [];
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
  getDb: () => ({ captures: { toArray: async () => captures } }),
}));
const { deleteCapture, dismissCapture, restoreCapture } = vi.hoisted(() => ({
  deleteCapture: vi.fn(),
  dismissCapture: vi.fn(),
  restoreCapture: vi.fn(),
}));
vi.mock('@/lib/captures', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/captures')>()),
  deleteCapture,
  dismissCapture,
  restoreCapture,
}));

const { default: InboxPage } = await import('./page');

afterEach(() => {
  cleanup();
  captures = [];
  deleteCapture.mockReset();
  dismissCapture.mockReset();
  restoreCapture.mockReset();
});

const capture = {
  id: 'c-1',
  raw: 'Call the bank',
  source: 'text',
  status: 'pending',
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
} as Partial<Capture>;

describe('InboxPage row failures', () => {
  it('reports a dismiss that fails instead of doing nothing', async () => {
    captures = [capture];
    dismissCapture.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(InboxPage));
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss capture: Call the bank' }));

    expect(dismissCapture).toHaveBeenCalledWith('c-1');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not dismiss this capture. Database closed',
    );
  });

  it('reports a delete that fails instead of doing nothing', async () => {
    captures = [capture];
    deleteCapture.mockRejectedValueOnce(new TypeError('boom'));
    render(createElement(InboxPage));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete capture: Call the bank' }));
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Delete capture: Call the bank. Activate again to confirm',
      }),
    );

    expect(deleteCapture).toHaveBeenCalledWith('c-1');
    expect((await screen.findByRole('alert')).textContent).toBe('Could not delete this capture.');
  });
});

describe('InboxPage focus after a row leaves the list', () => {
  const second = { ...capture, id: 'c-2', raw: 'Book flights' } as Partial<Capture>;

  it('moves focus to the next capture’s dismiss button', async () => {
    captures = [capture, second];
    dismissCapture.mockImplementation(async (id: string) => {
      captures = captures.map((c) => (c.id === id ? { ...c, status: 'dismissed' } : c));
    });
    render(createElement(InboxPage));
    const dismiss = await screen.findByRole('button', { name: 'Dismiss capture: Call the bank' });
    dismiss.focus();

    await act(async () => fireEvent.click(dismiss));
    await act(async () => refresh());

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Dismiss capture: Book flights' }),
    );
  });

  it('moves focus to the next capture’s delete button after a confirmed delete', async () => {
    captures = [capture, second];
    deleteCapture.mockImplementation(async (id: string) => {
      captures = captures.filter((c) => c.id !== id);
    });
    render(createElement(InboxPage));
    const remove = await screen.findByRole('button', { name: 'Delete capture: Call the bank' });
    remove.focus();

    fireEvent.click(remove);
    await act(async () => fireEvent.click(remove));
    await act(async () => refresh());

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Delete capture: Book flights' }),
    );
  });
});

describe('InboxPage restore', () => {
  const restore = 'Move capture back to pending: Call the bank';

  it('moves a dismissed capture back to pending, and offers it on no other row', async () => {
    captures = [capture];
    restoreCapture.mockImplementation(async () => {
      captures = [capture];
    });
    const { unmount } = render(createElement(InboxPage));
    await screen.findByRole('button', { name: 'Dismiss capture: Call the bank' });
    expect(screen.queryByRole('button', { name: restore })).toBeNull();
    unmount();

    captures = [{ ...capture, status: 'dismissed' }];
    render(createElement(InboxPage));
    fireEvent.click(await screen.findByRole('button', { name: 'Dismissed' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: restore })));
    await act(async () => refresh());

    expect(restoreCapture).toHaveBeenCalledWith('c-1');
    expect(screen.getByText('No dismissed captures.')).toBeTruthy();
  });

  it('reports a restore that fails', async () => {
    captures = [{ ...capture, status: 'dismissed' }];
    restoreCapture.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(InboxPage));
    fireEvent.click(await screen.findByRole('button', { name: 'Dismissed' }));
    fireEvent.click(screen.getByRole('button', { name: restore }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not move this capture back to pending. Database closed',
    );
  });
});
