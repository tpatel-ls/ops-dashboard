// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({ tasks: undefined as Task[] | undefined }));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => mocks.tasks }));

const { TagsIndex } = await import('./tags-index');

afterEach(() => {
  cleanup();
  mocks.tasks = undefined;
});

const task = (id: string, tags: string[], status: Task['status'] = 'todo') =>
  ({ id, title: id, status, tags }) as Task;

describe('TagsIndex', () => {
  it('names each tag chip with what its count means', () => {
    mocks.tasks = [task('a', ['urgent', 'home']), task('b', ['urgent'])];
    render(createElement(TagsIndex));

    expect(screen.getByRole('button', { name: '#urgent, 2 tasks' })).toBeTruthy();
    const home = screen.getByRole('button', { name: '#home, 1 task' });

    fireEvent.click(home);
    expect(home.getAttribute('aria-pressed')).toBe('true');
  });

  it('marks finished and archived tasks in the list', () => {
    mocks.tasks = [
      task('Open one', ['home']),
      task('Done one', ['home'], 'done'),
      task('Shelved one', ['home'], 'archived'),
    ];
    render(createElement(TagsIndex));

    const row = (title: string) => screen.getByText(title).closest('button')!;
    expect(row('Open one').textContent).toBe('Open one#home');
    expect(row('Done one').textContent).toBe('Done onedone#home');
    expect(screen.getByText('Done one').className).toContain('line-through');
    expect(row('Shelved one').textContent).toBe('Shelved onearchived#home');
    expect(screen.getByText('Shelved one').className).not.toContain('line-through');
  });

  it('lists open tasks before finished and archived ones', () => {
    mocks.tasks = [
      task('Old shelved', ['home'], 'archived'),
      task('Old done', ['home'], 'done'),
      task('Later open', ['home']),
      { ...task('Due open', ['home']), dueAt: '2026-01-05T12:00:00.000Z' },
    ];
    render(createElement(TagsIndex));

    const rows = screen.getAllByRole('listitem').map((row) => row.textContent);
    expect(rows).toEqual([
      'Due open#home',
      'Later open#home',
      'Old donedone#home',
      'Old shelvedarchived#home',
    ]);
  });

  it('says the tags are loading instead of claiming there are none', () => {
    render(createElement(TagsIndex));

    expect(screen.queryByText(/No tags yet/)).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Loading tags');
  });
});
