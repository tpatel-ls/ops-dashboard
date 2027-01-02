// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const board = { id: 'wb-1', name: 'Plan', document: {} };
const saveWhiteboard = vi.fn<(id: string, document: unknown) => Promise<void>>();

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => board }));
vi.mock('@/lib/whiteboards', () => ({
  availableWhiteboard: (value: unknown) => value,
  saveWhiteboard,
}));
// Stand in for the tldraw canvas: one button emits a snapshot.
vi.mock('next/dynamic', async () => {
  const { createElement: h } = await import('react');
  return {
    default:
      () =>
      ({
        onSnapshot,
        onLoadError,
      }: {
        onSnapshot: (doc: unknown) => void;
        onLoadError?: () => void;
      }) =>
        h('div', null, [
          h(
            'button',
            { key: 'draw', type: 'button', onClick: () => onSnapshot({ shapes: 1 }) },
            'Draw',
          ),
          h('button', { key: 'fail', type: 'button', onClick: () => onLoadError?.() }, 'Fail load'),
        ]),
  };
});

const { WhiteboardEditor } = await import('./whiteboard-editor');

afterEach(() => {
  cleanup();
  saveWhiteboard.mockReset();
});

describe('WhiteboardEditor', () => {
  it('names the board that is open', () => {
    render(createElement(WhiteboardEditor, { id: 'wb-1' }));

    expect(screen.getByRole('heading', { name: 'Plan' })).toBeTruthy();
  });

  it('says when a canvas change failed to save, and clears once one succeeds', async () => {
    saveWhiteboard.mockRejectedValueOnce(new DOMException('Quota', 'QuotaExceededError'));
    render(createElement(WhiteboardEditor, { id: 'wb-1' }));

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Draw' })));
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not save the latest whiteboard changes.',
    );

    saveWhiteboard.mockResolvedValueOnce(undefined);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Draw' })));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveWhiteboard).toHaveBeenCalledWith('wb-1', { shapes: 1 });
  });

  it('says when the stored board could not be opened, so edits here are not saved', async () => {
    render(createElement(WhiteboardEditor, { id: 'wb-1' }));

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Fail load' })));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'This whiteboard could not be opened on this device, so changes here will not be saved. It may have been saved by a newer version of the app: reload to update, then open it again.',
    );
  });
});
