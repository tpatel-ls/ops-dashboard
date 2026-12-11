// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({ setTaskStatus: vi.fn(), data: { tasks: [] as Task[] } }));
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () => ({ tasks: mocks.data.tasks, projects: [], organizations: [] }),
}));
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  setTaskStatus: mocks.setTaskStatus,
}));

const { KanbanBoard } = await import('./kanban-board');

afterEach(() => {
  cleanup();
  mocks.setTaskStatus.mockReset();
  mocks.data = { tasks: [] };
});

const task = (status: Task['status']) =>
  ({ id: 't1', title: 'Pay invoice', status, priority: 0, tags: [] }) as unknown as Task;

/** Clicks a card control, then re-renders the board with the stored status. */
async function press(name: string, rerender: () => void) {
  const button = screen.getByRole('button', { name });
  button.focus();
  await act(async () => fireEvent.click(button));
  // Browsers drop focus from a removed element; the old card is unmounted here.
  act(rerender);
}

function renderBoard(status: Task['status']) {
  mocks.data = { tasks: [task(status)] };
  const view = render(createElement(KanbanBoard));
  mocks.setTaskStatus.mockImplementation(async (_id: string, next: Task['status']) => {
    mocks.data = { tasks: [task(next)] };
  });
  return () => view.rerender(createElement(KanbanBoard));
}

const lane = (name: string) =>
  screen.getByRole('heading', { name }).closest('section') as HTMLElement;

describe('KanbanBoard focus when a card changes lane', () => {
  it('keeps focus on the same lane arrow after a move to the next lane', async () => {
    const rerender = renderBoard('todo');

    await press('Move Pay invoice to In progress', rerender);

    expect(lane('In progress').contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Move Pay invoice to Done' }),
    );
  });

  it('focuses the card when it reaches the last lane', async () => {
    const rerender = renderBoard('doing');

    await press('Move Pay invoice to Done', rerender);

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open Pay invoice' }));
    expect(lane('Done').contains(document.activeElement)).toBe(true);
  });

  it('keeps focus on the check after completing a card', async () => {
    const rerender = renderBoard('todo');

    await press('Complete Pay invoice', rerender);

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Move Pay invoice to To do' }),
    );
  });

  it('leaves focus where it was when the move fails', async () => {
    const rerender = renderBoard('todo');
    mocks.setTaskStatus.mockRejectedValue(new Error('Database closed'));

    await press('Move Pay invoice to In progress', rerender);

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Move Pay invoice to In progress' }),
    );
  });
});
