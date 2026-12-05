// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNow } from './use-now';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
}

describe('useNow', () => {
  it('advances once per interval without any other render', () => {
    vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
    const { result } = renderHook(() => useNow(60_000));
    expect(result.current.getTime()).toBe(new Date(2026, 11, 5, 9, 0).getTime());

    act(() => vi.advanceTimersByTime(59_000));
    expect(result.current.getTime()).toBe(new Date(2026, 11, 5, 9, 0).getTime());

    act(() => vi.advanceTimersByTime(1_000));
    expect(result.current.getTime()).toBe(new Date(2026, 11, 5, 9, 1).getTime());
  });

  it('catches up when the page becomes visible after the device slept', () => {
    vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
    const { result } = renderHook(() => useNow(60_000));

    // A suspended device does not run the interval on time.
    vi.setSystemTime(new Date(2026, 11, 5, 13, 30));
    setVisibility('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current.getTime()).toBe(new Date(2026, 11, 5, 13, 30).getTime());
  });

  it('does not refresh when the page is hidden', () => {
    vi.setSystemTime(new Date(2026, 11, 5, 9, 0));
    const { result } = renderHook(() => useNow(60_000));

    vi.setSystemTime(new Date(2026, 11, 5, 9, 0, 30));
    setVisibility('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(result.current.getTime()).toBe(new Date(2026, 11, 5, 9, 0).getTime());
    setVisibility('visible');
  });

  it('stops its timer and listener on unmount', () => {
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { unmount } = renderHook(() => useNow(60_000));

    unmount();

    expect(removeListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);
  });
});
