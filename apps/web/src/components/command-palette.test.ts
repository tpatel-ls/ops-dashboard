// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// cmdk measures its list and scrolls the active item into view; jsdom has neither.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
Element.prototype.scrollIntoView = () => {};

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('./org-switcher', () => ({ useActiveOrgs: () => [] }));

const { useAppStore } = await import('@/lib/app-store');
const { CommandPalette } = await import('./command-palette');

afterEach(() => {
  cleanup();
  act(() => useAppStore.getState().closePalette());
});

describe('CommandPalette create task', () => {
  it('reports a rejected title instead of throwing to the error boundary', async () => {
    act(() => useAppStore.getState().openPalette());
    render(createElement(CommandPalette));
    // Task titles are limited to 500 characters, so the real addTask rejects this one.
    const title = 'x'.repeat(501);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: title } });
    fireEvent.click(await screen.findByText('Create task'));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this task. Your text is still here. Task title must contain at most 500 characters.',
    );
    expect((input as HTMLInputElement).value).toBe(title);
    expect(useAppStore.getState().paletteOpen).toBe(true);
  });
});

describe('CommandPalette reopen', () => {
  async function failAdd() {
    act(() => useAppStore.getState().openPalette());
    const view = render(createElement(CommandPalette));
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'x'.repeat(501) } });
    fireEvent.click(await screen.findByText('Create task'));
    await screen.findByRole('alert');
    return view;
  }

  function reopen() {
    act(() => useAppStore.getState().openPalette());
    expect((screen.getByRole('combobox') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  }

  it('starts empty after closing with the close button', async () => {
    await failAdd();
    fireEvent.click(screen.getByRole('button', { name: 'Close command palette' }));
    expect(useAppStore.getState().paletteOpen).toBe(false);

    reopen();
  });

  it('starts empty after closing with Escape', async () => {
    await failAdd();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(useAppStore.getState().paletteOpen).toBe(false);

    reopen();
  });
});

describe('CommandPalette static entries', () => {
  it('narrows the jump, context, and action entries to the query', () => {
    act(() => useAppStore.getState().openPalette());
    render(createElement(CommandPalette));
    expect(screen.getByText('Inbox')).toBeTruthy();
    expect(screen.getByText('Switch to Personal')).toBeTruthy();

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'settings' } });

    expect(screen.getByText('Settings')).toBeTruthy();
    expect(screen.queryByText('Inbox')).toBeNull();
    expect(screen.queryByText('Switch to Personal')).toBeNull();
    expect(screen.queryByText('Review today')).toBeNull();
    // Creating a task from the text is still offered first.
    expect(screen.getByText('Create task')).toBeTruthy();
  });

  it('finds an entry by its keywords', () => {
    act(() => useAppStore.getState().openPalette());
    render(createElement(CommandPalette));

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'roll forward' } });

    expect(screen.getByText('Review today')).toBeTruthy();
    expect(screen.queryByText('Settings')).toBeNull();
  });
});
