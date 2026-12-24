// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const DRAFT_KEY = 'ops:notepad-draft';
let voiceError: string | null = null;
let searchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({ useSearchParams: () => searchParams }));
vi.mock('@/lib/route-items', () => ({ processBrainDump: vi.fn(async () => []) }));
vi.mock('@/lib/use-voice-input', () => ({
  useVoiceInput: () => ({
    available: false,
    listening: false,
    transcribing: false,
    error: voiceError,
    toggle: vi.fn(),
  }),
}));

const { Notepad } = await import('./notepad');
const { processBrainDump } = await import('@/lib/route-items');

beforeEach(() => {
  vi.useFakeTimers();
  searchParams = new URLSearchParams();
});

afterEach(() => {
  cleanup();
  voiceError = null;
  vi.useRealTimers();
  window.localStorage.clear();
});

function type(text: string) {
  fireEvent.change(screen.getByLabelText('Work intake'), { target: { value: text } });
}

describe('Notepad draft', () => {
  it('keeps edits made after the debounce when the page is left', () => {
    const { unmount } = render(createElement(Notepad));

    type('Call the vendor about renewal');
    act(() => vi.advanceTimersByTime(500));
    unmount();

    expect(window.localStorage.getItem(DRAFT_KEY)).toBe('Call the vendor about renewal');
  });

  it('keeps edits typed just before the page is left', () => {
    window.localStorage.setItem(DRAFT_KEY, 'Earlier draft');
    const { unmount } = render(createElement(Notepad));

    type('Earlier draft\nNew line');
    unmount();

    expect(window.localStorage.getItem(DRAFT_KEY)).toBe('Earlier draft\nNew line');
  });

  it('adds shared text below an unfinished draft instead of replacing it', () => {
    window.localStorage.setItem(DRAFT_KEY, 'Unfinished plan');
    searchParams = new URLSearchParams({ title: 'Article', url: 'https://example.com/a' });
    render(createElement(Notepad));

    expect(screen.getByLabelText('Work intake')).toHaveProperty(
      'value',
      'Unfinished plan\nArticle\nhttps://example.com/a',
    );
  });

  it('does not append the shared text again when the share URL reloads', () => {
    window.localStorage.setItem(DRAFT_KEY, 'Unfinished plan\nArticle');
    searchParams = new URLSearchParams({ title: 'Article' });
    render(createElement(Notepad));

    expect(screen.getByLabelText('Work intake')).toHaveProperty(
      'value',
      'Unfinished plan\nArticle',
    );
  });

  it('opens a share on its own when there is no draft', () => {
    searchParams = new URLSearchParams({ text: 'Shared note' });
    render(createElement(Notepad));

    expect(screen.getByLabelText('Work intake')).toHaveProperty('value', 'Shared note');
  });

  it('takes the shared text out of the address once it is in the draft', () => {
    window.history.replaceState(null, '', '/notepad?text=Shared+note&keep=1#top');
    searchParams = new URLSearchParams({ text: 'Shared note' });
    render(createElement(Notepad));

    expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
      '/notepad?keep=1#top',
    );
    window.history.replaceState(null, '', '/');
  });
});

describe('Notepad capture', () => {
  it('returns focus to the field after a capture is routed', async () => {
    render(createElement(Notepad));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Work intake');
    // Browsers blur a focused textarea when it becomes disabled for routing;
    // jsdom does not, so the routing stands in for that focus loss.
    vi.mocked(processBrainDump).mockImplementationOnce(async () => {
      field.blur();
      return [
        {
          captureId: 'c1',
          kind: 'task',
          title: 'Email Sam',
          recordType: 'task',
          recordId: 't1',
          undo: async () => {},
        },
      ];
    });

    field.focus();
    type('email sam');
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    });

    expect(processBrainDump).toHaveBeenCalledWith('email sam', 'notepad', expect.any(Function));
    expect(field.value).toBe('');
    expect(document.activeElement).toBe(field);
  });

  it('heads the session feed under the page title once something is routed', async () => {
    render(createElement(Notepad));
    expect(screen.queryByRole('heading', { level: 2, name: 'This session' })).toBeNull();
    vi.mocked(processBrainDump).mockResolvedValueOnce([
      {
        captureId: 'c1',
        kind: 'task',
        title: 'Email Sam',
        recordType: 'task',
        recordId: 't1',
        undo: async () => {},
      },
    ]);

    type('email sam');
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('Work intake'), { key: 'Enter', ctrlKey: true });
    });

    expect(screen.getByRole('heading', { level: 1, name: 'Work notes' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'This session' })).toBeTruthy();
  });

  it('says why dictation failed', () => {
    voiceError = 'Microphone access was not available.';
    render(createElement(Notepad));

    expect(screen.getByRole('alert').textContent).toBe('Microphone access was not available.');
  });

  it('keeps the notes and says so when nothing could be saved', async () => {
    render(createElement(Notepad));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Work intake');
    vi.mocked(processBrainDump).mockResolvedValueOnce([]);

    type('email sam');
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    });

    expect(field.value).toBe('email sam');
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing could be saved/);
  });

  it('keeps the notes when the local database cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(createElement(Notepad));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Work intake');
    vi.mocked(processBrainDump).mockRejectedValueOnce(new Error('database closed'));

    type('email sam');
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    });

    expect(field.value).toBe('email sam');
    expect(screen.getByRole('alert').textContent).toMatch(/Nothing could be saved/);
  });

  it('keeps only the items that failed when the rest were saved', async () => {
    render(createElement(Notepad));
    const field = screen.getByLabelText<HTMLTextAreaElement>('Work intake');
    vi.mocked(processBrainDump).mockImplementationOnce(async (_raw, _source, onFailed) => {
      onFailed?.('call the vendor');
      return [
        {
          captureId: 'c1',
          kind: 'task',
          title: 'Email Sam',
          recordType: 'task',
          recordId: 't1',
          undo: async () => {},
        },
      ];
    });

    type('email sam\ncall the vendor');
    await act(async () => {
      fireEvent.keyDown(field, { key: 'Enter', ctrlKey: true });
    });

    expect(screen.getByText('Email Sam')).toBeTruthy();
    expect(field.value).toBe('call the vendor');
    expect(window.localStorage.getItem(DRAFT_KEY)).toBe('call the vendor');
    expect(screen.getByRole('alert').textContent).toMatch(/Could not save 1 item\./);
  });

  it('reports an undo that fails and keeps the item undoable', async () => {
    render(createElement(Notepad));
    const undo = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Routine is not active on this date.'))
      .mockResolvedValueOnce();
    vi.mocked(processBrainDump).mockResolvedValueOnce([
      {
        captureId: 'c1',
        kind: 'habit',
        title: 'Ran 5k',
        recordType: 'routineCheck',
        recordId: 'r1',
        undo,
      },
    ]);
    type('ran 5k');
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('Work intake'), { key: 'Enter', ctrlKey: true });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo Ran 5k' }));
    });
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not undo Ran 5k. Routine is not active on this date.',
    );
    expect(screen.queryByText('undone')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Undo Ran 5k' }));
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('undone')).toBeTruthy();
  });

  it('moves focus to the row once its undo button is gone', async () => {
    render(createElement(Notepad));
    vi.mocked(processBrainDump).mockResolvedValueOnce([
      {
        captureId: 'c1',
        kind: 'task',
        title: 'Email Sam',
        recordType: 'task',
        recordId: 't1',
        undo: async () => {},
      },
    ]);
    type('email sam');
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('Work intake'), { key: 'Enter', ctrlKey: true });
    });

    const undo = screen.getByRole('button', { name: 'Undo Email Sam' });
    undo.focus();
    await act(async () => {
      fireEvent.click(undo);
    });

    expect(document.activeElement).toBe(screen.getByText('Email Sam').closest('li'));
  });
});
