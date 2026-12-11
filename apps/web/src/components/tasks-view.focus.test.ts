// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => mocks.data }));
const setTaskStatus = vi.fn();
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  setTaskStatus,
}));

const { TasksView } = await import('./tasks-view');

afterEach(() => {
  cleanup();
  setTaskStatus.mockReset();
});

function task(id: string, order: number, patch: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
    status: 'todo',
    priority: 0,
    tags: [],
    reminders: [],
    checklist: [],
    order,
    createdAt: '2026-11-01T12:00:00.000Z',
    updatedAt: '2026-11-01T12:00:00.000Z',
    version: 1,
    deviceId: 'test',
    ...patch,
  };
}

function viewData(allTasks: Task[]) {
  return {
    allTasks,
    activeProjects: [],
    activeDomains: [],
    projectMap: new Map(),
    organizationMap: new Map(),
  };
}

/** Renders the list, then re-renders it with what the write stored. */
async function toggle(name: string, rerender: () => void) {
  const button = screen.getByRole('button', { name });
  button.focus();
  await act(async () => fireEvent.click(button));
  act(rerender);
}

function renderTasks(tasks: Task[]) {
  mocks.data = viewData(tasks);
  const view = render(createElement(TasksView));
  setTaskStatus.mockImplementation(async (id: string, status: Task['status']) => {
    tasks = tasks.map((t) => (t.id === id ? { ...t, status } : t));
  });
  return () => {
    mocks.data = viewData(tasks);
    view.rerender(createElement(TasksView));
  };
}

describe('TasksView focus after a task leaves the list', () => {
  it('moves focus to the next task’s Complete button after a completion', async () => {
    const rerender = renderTasks([task('Pay invoice', 0), task('Draft memo', 1)]);
    const [first, second] = screen
      .getAllByRole('button', { name: /^Complete / })
      .map((button) => button.getAttribute('aria-label')!);

    await toggle(first!, rerender);

    expect(document.activeElement).toBe(screen.getByRole('button', { name: second }));
  });

  it('keeps focus on the task list once the last open task is completed', async () => {
    const rerender = renderTasks([task('Pay invoice', 0)]);

    await toggle('Complete Pay invoice', rerender);

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(screen.getByText('No open tasks.'))).toBe(true);
  });

  it('leaves focus on the button when completing fails', async () => {
    renderTasks([task('Pay invoice', 0), task('Draft memo', 1)]);
    setTaskStatus.mockRejectedValue(new Error('Database closed'));
    const button = screen.getByRole('button', { name: 'Complete Pay invoice' });
    button.focus();
    await act(async () => fireEvent.click(button));

    expect(document.activeElement).toBe(button);
  });
});
