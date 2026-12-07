// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STORAGE_KEY, ThemeProvider } from './theme-provider';

function storageChange(key: string | null, newValue: string | null) {
  if (key && newValue !== null) window.localStorage.setItem(key, newValue);
  window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
}

describe('ThemeProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    document.documentElement.className = '';
  });

  it('follows a theme picked in another tab', () => {
    window.localStorage.setItem(STORAGE_KEY, 'light');
    render(createElement(ThemeProvider, null, null));
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    act(() => storageChange(STORAGE_KEY, 'dark'));

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('falls back to the system theme when another tab clears storage', () => {
    window.localStorage.setItem(STORAGE_KEY, 'dark');
    render(createElement(ThemeProvider, null, null));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    act(() => {
      window.localStorage.clear();
      storageChange(null, null);
    });

    expect(document.documentElement.dataset.theme).toBe('light');
  });

  it('ignores changes to other keys', () => {
    window.localStorage.setItem(STORAGE_KEY, 'dark');
    render(createElement(ThemeProvider, null, null));

    act(() => storageChange('ops.other', 'light'));

    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
