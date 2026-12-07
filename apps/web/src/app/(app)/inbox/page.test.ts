// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Capture } from '@ops-dashboard/core';

let captures: Partial<Capture>[] = [];
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        void query().then(setValue);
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
const { deleteCapture, dismissCapture } = vi.hoisted(() => ({
  deleteCapture: vi.fn(),
  dismissCapture: vi.fn(),
}));
vi.mock('@/lib/captures', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/captures')>()),
  deleteCapture,
  dismissCapture,
}));

const { default: InboxPage } = await import('./page');

afterEach(() => {
  cleanup();
  captures = [];
  deleteCapture.mockReset();
  dismissCapture.mockReset();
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
