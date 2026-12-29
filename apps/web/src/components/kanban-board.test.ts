// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  addTask: vi.fn(),
  setTaskStatus: vi.fn(),
  tasks: [] as unknown[],
  loaded: true,
}));
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () =>
    mocks.loaded ? { tasks: mocks.tasks, projects: [], organizations: [] } : undefined,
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
  mocks.loaded = true;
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

describe('KanbanBoard before the first read', () => {
  it('does not count or call the lanes empty before the tasks load', () => {
    mocks.loaded = false;
    render(createElement(KanbanBoard));

    expect(screen.getAllByRole('heading', { level: 2 })).toHaveLength(3);
    expect(screen.queryByText('No tasks here')).toBeNull();
    expect(screen.queryByText(/\b0 tasks\b/)).toBeNull();
  });

  it('calls the lanes empty once the read finds no tasks', () => {
    render(createElement(KanbanBoard));

    expect(screen.getAllByText('No tasks here')).toHaveLength(3);
    expect(screen.getAllByText('0 tasks').length).toBeGreaterThan(0);
  });
});

describe('KanbanBoard card order', () => {
  it('leads with the most pressing open work and the latest finished work', () => {
    const card = (id: string, patch: object) => ({
      id,
      title: id,
      status: 'todo',
      priority: 0,
      tags: [],
      ...patch,
    });
    mocks.tasks = [
      card('Someday', {}),
      card('Next week', { scheduledFor: '2026-12-08' }),
      card('Critical', { priority: 3 }),
      card('Tomorrow', { scheduledFor: '2026-12-02' }),
      card('Finished in May', { status: 'done', completedAt: '2026-05-01T12:00:00.000Z' }),
      card('Finished just now', { status: 'done', completedAt: '2026-12-01T12:00:00.000Z' }),
    ];
    render(createElement(KanbanBoard));

    const cards = (lane: string) =>
      within(screen.getByRole('region', { name: lane }))
        .getAllByRole('button', { name: /^Open / })
        .map((element) => element.getAttribute('aria-label'));
    expect(cards('To do')).toEqual([
      'Open Tomorrow',
      'Open Next week',
      'Open Critical',
      'Open Someday',
    ]);
    expect(cards('Done')).toEqual(['Open Finished just now', 'Open Finished in May']);
  });
});
