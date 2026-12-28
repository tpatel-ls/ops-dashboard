// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '@ops-dashboard/core';

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));

const { modalLayerOpen, useModalLayer } = await import('./modal-layer');
const { useAppStore } = await import('./app-store');
const { HelpOverlay } = await import('@/components/help-overlay');
const { ProjectDetail } = await import('@/components/project-detail');

afterEach(() => {
  cleanup();
  useAppStore.setState({ helpOpen: false });
});

function Layer({ open, onTop }: { open: boolean | string | null; onTop: () => void }) {
  const isTopLayer = useModalLayer(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (isTopLayer(event)) onTop();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isTopLayer, onTop, open]);
  return null;
}

describe('useModalLayer', () => {
  it('gives a key to the overlay opened last, and to the one under it once that closes', () => {
    const lower = vi.fn();
    const upper = vi.fn();
    const view = (upperOpen: boolean) => [
      createElement(Layer, { key: 'a', open: true, onTop: lower }),
      createElement(Layer, { key: 'b', open: upperOpen, onTop: upper }),
    ];
    const { rerender, unmount } = render(createElement('div', null, view(true)));

    fireEvent.keyDown(document, { key: 'Tab' });
    expect([lower.mock.calls.length, upper.mock.calls.length]).toEqual([0, 1]);

    rerender(createElement('div', null, view(false)));
    fireEvent.keyDown(document, { key: 'Tab' });
    expect([lower.mock.calls.length, upper.mock.calls.length]).toEqual([1, 1]);

    unmount();
    expect(modalLayerOpen()).toBe(false);
  });

  it('brings an overlay back to the top when it opens another record', () => {
    const drawer = vi.fn();
    const panel = vi.fn();
    const view = (id: string) => [
      createElement(Layer, { key: 'a', open: id, onTop: drawer }),
      createElement(Layer, { key: 'b', open: true, onTop: panel }),
    ];
    const { rerender } = render(createElement('div', null, view('task-1')));
    rerender(createElement('div', null, view('task-2')));

    fireEvent.keyDown(document, { key: 'Tab' });

    expect(drawer).toHaveBeenCalledTimes(1);
    expect(panel).not.toHaveBeenCalled();
  });
});

describe('an overlay opened over a project panel', () => {
  function openHelpOverProject() {
    const onClose = vi.fn();
    const project = {
      id: 'p-1',
      name: 'Launch',
      status: 'active',
      kind: 'project',
      milestones: [],
      checklists: [],
    } as unknown as Project;
    render(
      createElement(
        'div',
        null,
        createElement(HelpOverlay),
        createElement(ProjectDetail, { project, onClose, domains: [] }),
      ),
    );
    act(() => useAppStore.setState({ helpOpen: true }));
    const help = screen
      .getAllByRole('dialog')
      .find((dialog) => !dialog.textContent?.includes('Launch'))!;
    const button = help.querySelector('button')!;
    button.focus();
    return { button, help, onClose };
  }

  it('keeps Tab inside it instead of handing focus to the project behind', () => {
    const { button, help } = openHelpOverProject();

    fireEvent.keyDown(button, { key: 'Tab' });

    expect(help.contains(document.activeElement)).toBe(true);
  });

  it('closes alone on the first Escape', () => {
    const { button, onClose } = openHelpOverProject();

    fireEvent.keyDown(button, { key: 'Escape' });
    expect(useAppStore.getState().helpOpen).toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
