// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addTask: vi.fn(),
  setTaskStatus: vi.fn(),
  tasks: [] as unknown[],
}));
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () => ({ tasks: mocks.tasks, projects: [], organizations: [] }),
}));
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  addTask: mocks.addTask,
  setTaskStatus: mocks.setTaskStatus,
}));

const { KanbanBoard } = await import('./kanban-board');

// Browsers drop focus from a field once it is disabled; jsdom does not, so the
// save blurs it to stand in for that.
function blurWhileSaving() {
  (document.activeElement as HTMLElement | null)?.blur();
}

afterEach(() => {
  cleanup();
  mocks.addTask.mockReset();
  mocks.setTaskStatus.mockReset();
  mocks.tasks = [];
});

async function addToFirstLane(text: string) {
  render(createElement(KanbanBoard));
  const field = screen.getAllByPlaceholderText('Add task')[0] as HTMLInputElement;
  field.focus();
  fireEvent.change(field, { target: { value: text } });
  await act(async () => {
    fireEvent.submit(field.closest('form')!);
  });
  return field;
}

describe('KanbanBoard add task', () => {
  it('returns focus to the field with the draft kept when the save fails', async () => {
    mocks.addTask.mockImplementation(async () => {
      blurWhileSaving();
      throw new Error('Task title must contain at most 500 characters.');
    });

    const field = await addToFirstLane('Draft task');

    expect(mocks.addTask).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.value).toBe('Draft task');
    expect(field.disabled).toBe(false);
  });

  it('returns focus to the cleared field after a successful add', async () => {
    mocks.addTask.mockImplementation(async () => blurWhileSaving());

    const field = await addToFirstLane('Next task');

    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.value).toBe('');
  });
});

describe('KanbanBoard column counts', () => {
  it('say what each lane count counts', () => {
    render(createElement(KanbanBoard));
    for (const name of ['To do', 'In progress', 'Done']) {
      expect(within(screen.getByRole('region', { name })).getByText('0 tasks')).toBeTruthy();
    }
  });
});

describe('KanbanBoard move failure', () => {
  const task = {
    id: 't1',
    title: 'Write brief',
    status: 'todo',
    priority: 0,
    tags: [],
    reminders: [],
    checklist: [],
    order: 0,
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
    version: 1,
    deviceId: 'test',
  };

  it('reports a completion that fails instead of doing nothing', async () => {
    mocks.tasks = [task];
    mocks.setTaskStatus.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(KanbanBoard));
    fireEvent.click(screen.getByRole('button', { name: 'Complete Write brief' }));

    expect(mocks.setTaskStatus).toHaveBeenCalledWith('t1', 'done');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not move this task. Database closed',
    );
  });

  it('reports a lane move that fails', async () => {
    mocks.tasks = [task];
    mocks.setTaskStatus.mockRejectedValueOnce(new Error('Database closed'));
    render(createElement(KanbanBoard));
    fireEvent.click(screen.getByRole('button', { name: /^Move Write brief to (?!To do)/ }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not move this task. Database closed',
    );
  });
});
