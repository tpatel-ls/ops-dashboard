// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Whiteboard } from '@ops-dashboard/core';

const { renameWhiteboard } = vi.hoisted(() => ({ renameWhiteboard: vi.fn() }));
vi.mock('@/lib/whiteboards', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/whiteboards')>()),
  renameWhiteboard,
}));

const { WhiteboardCard } = await import('./whiteboard-list');

afterEach(() => {
  cleanup();
  renameWhiteboard.mockReset();
});

const board = {
  id: 'wb-1',
  name: 'Lanch map',
  updatedAt: '2026-12-30T12:00:00.000Z',
} as unknown as Whiteboard;
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText('New whiteboard name'), { target: { value } });

describe('WhiteboardCard rename', () => {
  it('saves the new name and returns focus to the Rename button', async () => {
    renameWhiteboard.mockResolvedValue(undefined);
    render(createElement(WhiteboardCard, { board }));
    await press('Rename Lanch map');
    expect(document.activeElement).toBe(screen.getByLabelText('New whiteboard name'));
    type('Launch map');
    await press('Save');

    expect(renameWhiteboard).toHaveBeenCalledWith('wb-1', 'Launch map');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename Lanch map' }));
  });

  it('writes nothing when the name was not edited or the form is left with Escape', async () => {
    render(createElement(WhiteboardCard, { board }));
    await press('Rename Lanch map');
    await press('Save');
    await press('Rename Lanch map');
    type('Other');
    fireEvent.keyDown(screen.getByLabelText('New whiteboard name'), { key: 'Escape' });

    expect(renameWhiteboard).not.toHaveBeenCalled();
    expect(screen.getByText('Lanch map')).toBeTruthy();
  });

  it('keeps the typed name when the save fails', async () => {
    renameWhiteboard.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(WhiteboardCard, { board }));
    await press('Rename Lanch map');
    type('Launch map');
    await press('Save');

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not rename this whiteboard. Your name is still here. Database closed',
    );
    expect((screen.getByLabelText('New whiteboard name') as HTMLInputElement).value).toBe(
      'Launch map',
    );
  });
});
