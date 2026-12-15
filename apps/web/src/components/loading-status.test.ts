// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { createElement, type ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Every view below shows its skeleton while its live query is still pending.
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));
vi.mock('@/lib/use-settings', () => ({ useLiveSettings: () => ({ slippingDays: 14 }) }));

afterEach(cleanup);

const views: Array<[string, () => Promise<ComponentType>, string]> = [
  ['NotesView', async () => (await import('./notes-view')).NotesView, 'Loading notes'],
  ['QuotesView', async () => (await import('./quotes-view')).QuotesView, 'Loading quotes'],
  ['BooksView', async () => (await import('./books-view')).BooksView, 'Loading books'],
  [
    'JournalList',
    async () => (await import('./journal-list')).JournalList,
    'Loading journal entries',
  ],
  ['DomainsView', async () => (await import('./domains-view')).DomainsView, 'Loading domains'],
  ['RoutinesView', async () => (await import('./routines-view')).RoutinesView, 'Loading routines'],
  ['TasksView', async () => (await import('./tasks-view')).TasksView, 'Loading tasks'],
  [
    'ProjectsBoard',
    async () => (await import('./projects-board')).ProjectsBoard,
    'Loading projects',
  ],
  ['TopThree', async () => (await import('./today/top-three')).TopThree, 'Loading top tasks'],
  [
    'RoutineChecklist',
    async () => (await import('./today/routine-checklist')).RoutineChecklist,
    'Loading routines',
  ],
  ['OpenTasks', async () => (await import('./today/open-tasks')).OpenTasks, 'Loading open tasks'],
  [
    'BriefingIntelligence',
    async () => (await import('./today/briefing-intelligence')).BriefingIntelligence,
    'Loading briefing',
  ],
  ['FoodView', async () => (await import('./food-view')).FoodView, 'Loading food log'],
  ['HabitsPage', async () => (await import('@/app/(app)/habits/page')).default, 'Loading activity'],
  [
    'WhiteboardEditor',
    async () => (await import('./whiteboard-editor')).WhiteboardEditor as ComponentType,
    'Loading whiteboard',
  ],
  [
    'TaskEditDrawer',
    async () => {
      const { useAppStore } = await import('@/lib/app-store');
      useAppStore.setState({ editTaskId: 'task-1' });
      return (await import('./task-edit-drawer')).TaskEditDrawer;
    },
    'Loading task',
  ],
  [
    'WorkLoggerDialog',
    async () => {
      const { useAppStore } = await import('@/lib/app-store');
      useAppStore.setState({ workLoggerOpen: true });
      return (await import('./work-logger-dialog')).WorkLoggerDialog;
    },
    'Loading logger',
  ],
];

describe('view loading skeletons', () => {
  it.each(views)(
    '%s announces what is loading',
    async (_name, load, label) => {
      render(createElement(await load()));
      // Some views have other status regions (a result count), so pick by the
      // announced label. A placeholder may also show its own hidden text.
      const status = screen
        .getAllByRole('status')
        .find((region) => region.querySelector('.sr-only')?.textContent === label);
      expect(status?.getAttribute('aria-busy')).toBe('true');
    },
    30_000,
  );

  it('hides the decorative skeleton from assistive technology', async () => {
    const { NotesView } = await import('./notes-view');
    render(createElement(NotesView));
    expect(screen.queryByRole('list')).toBeNull();
  });
});
