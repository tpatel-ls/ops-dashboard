// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const live = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => live.data }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ prefetch: () => {}, push: () => {} }) }));
vi.mock('@/lib/org-setup', () => ({ ensureOrgSetup: async () => {} }));
// Only the work logger is under test; the rest of the shell reads live data.
vi.mock('./command-palette', () => ({ CommandPalette: () => null }));
vi.mock('./task-edit-drawer', () => ({ TaskEditDrawer: () => null }));
vi.mock('./focus-mode', () => ({ FocusMode: () => null }));
vi.mock('./reminder-ticker', () => ({ ReminderTicker: () => null }));
vi.mock('./sync-boot', () => ({ SyncBoot: () => null }));
vi.mock('./app-badge-sync', () => ({ AppBadgeSync: () => null }));
vi.mock('./daily-review', () => ({ DailyReviewDialog: () => null }));
const addTask = vi.fn();
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  addTask,
}));

const { useAppStore } = await import('@/lib/app-store');
const { AppShell } = await import('./app-shell');

afterEach(() => {
  cleanup();
  addTask.mockReset();
  live.data = undefined;
  useAppStore.setState({ workLoggerOpen: false });
});

describe('AppShell Escape', () => {
  it('leaves the work logger open while its save runs', async () => {
    live.data = { organizations: [], projects: [] };
    let finish!: (error: Error) => void;
    addTask.mockImplementation(() => new Promise((_resolve, reject) => (finish = reject)));
    render(createElement(AppShell));
    act(() => useAppStore.getState().openWorkLogger('task'));
    fireEvent.change(screen.getByLabelText('Task'), { target: { value: 'Fix bug' } });
    const button = screen.getByRole('button', { name: 'Add task' });
    fireEvent.click(button);

    // From a button, not the text field, where global shortcuts are ignored.
    fireEvent.keyDown(button, { key: 'Escape' });

    expect(useAppStore.getState().workLoggerOpen).toBe(true);
    await act(async () => finish(new Error('Database closed')));
    expect(screen.getByText(/Could not save this task/)).toBeTruthy();
  });

  it('still closes the work logger while it is loading', () => {
    render(createElement(AppShell));
    act(() => useAppStore.getState().openWorkLogger('task'));
    expect(screen.getByText('Loading logger')).toBeTruthy();

    fireEvent.keyDown(document.body, { key: 'Escape' });

    expect(useAppStore.getState().workLoggerOpen).toBe(false);
  });
});
