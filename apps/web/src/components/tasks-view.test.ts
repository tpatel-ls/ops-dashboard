// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Domain, Task } from '@ops-dashboard/core';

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

function task(id: string, patch: Partial<Task> = {}): Task {
  return {
    id,
    title: id,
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
    ...patch,
  };
}

function viewData(domains: Domain[]) {
  return {
    allTasks: [task('Health task', { domainId: 'health' }), task('Other task')],
    activeProjects: [],
    activeDomains: domains,
    projectMap: new Map(),
    organizationMap: new Map(),
  };
}

const health = { id: 'health', name: 'Health' } as unknown as Domain;

describe('TasksView domain filter', () => {
  it('stops filtering by a domain once it is deleted elsewhere', () => {
    mocks.data = viewData([health]);
    const { rerender } = render(createElement(TasksView));
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    const picker = screen.getByLabelText('Domain') as HTMLSelectElement;
    fireEvent.change(picker, { target: { value: 'health' } });

    expect(screen.queryByText('Other task')).toBeNull();
    expect(screen.getByRole('button', { name: 'Domain: Health, remove filter' })).toBeTruthy();

    // The domain is deleted on another device and drops out of the live query.
    mocks.data = viewData([]);
    rerender(createElement(TasksView));

    expect(picker.value).toBe('');
    expect(screen.getByText('Health task')).toBeTruthy();
    expect(screen.getByText('Other task')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Clear filters' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe('TasksView empty state', () => {
  it('heads the empty list at level 2, directly under the page title', () => {
    mocks.data = { ...viewData([]), allTasks: [] };
    render(createElement(TasksView));

    expect(screen.getByRole('heading', { level: 2, name: 'No open tasks.' })).toBeTruthy();
  });
});

describe('TasksView active filter chips', () => {
  it('names the search and domain chips starting with their visible text', () => {
    mocks.data = viewData([health]);
    render(createElement(TasksView));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' gym ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    fireEvent.change(screen.getByLabelText('Domain'), { target: { value: 'health' } });

    for (const visible of ['Search: gym', 'Domain: Health']) {
      const chip = screen.getByText(visible).closest('button')!;
      expect(chip.getAttribute('aria-label')?.startsWith(visible)).toBe(true);
    }
  });
});

describe('TasksView row toggle failure', () => {
  it('reports a completion that fails instead of doing nothing', async () => {
    setTaskStatus.mockRejectedValueOnce(new Error('Database closed'));
    mocks.data = viewData([]);
    render(createElement(TasksView));
    fireEvent.click(screen.getByRole('button', { name: 'Complete Other task' }));

    expect(setTaskStatus).toHaveBeenCalledWith('Other task', 'done');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not complete this task. Database closed',
    );
  });
});

describe('TasksView empty list', () => {
  it('says a search matched nothing and offers to clear it', () => {
    mocks.data = viewData([health]);
    render(createElement(TasksView));
    fireEvent.change(screen.getByLabelText('Search tasks'), { target: { value: 'zebra' } });

    expect(screen.getByRole('heading', { name: 'No matching tasks.' })).toBeTruthy();
    expect(screen.queryByText('No open tasks.')).toBeNull();
    const clear = screen.getByRole('button', { name: 'Clear filters' });
    clear.focus();
    fireEvent.click(clear);

    expect(screen.getByRole('button', { name: 'Open Other task' })).toBeTruthy();
    expect(document.activeElement).not.toBe(document.body);
  });

  it('still says there are no open tasks when nothing is filtered', () => {
    mocks.data = { ...viewData([]), allTasks: [] };
    render(createElement(TasksView));

    expect(screen.getByRole('heading', { name: 'No open tasks.' })).toBeTruthy();
  });
});

describe('TasksView archived domains', () => {
  it('marks an archived domain in the filter, as the other pickers do', () => {
    const old = {
      id: 'old',
      name: 'Old Show',
      archivedAt: '2026-10-01T00:00:00.000Z',
    } as unknown as Domain;
    mocks.data = viewData([health, old]);
    render(createElement(TasksView));
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));

    const picker = screen.getByLabelText('Domain') as HTMLSelectElement;
    expect(Array.from(picker.options).map((option) => option.textContent)).toEqual([
      'All domains',
      'Health',
      'Old Show (archived)',
    ]);
  });
});
