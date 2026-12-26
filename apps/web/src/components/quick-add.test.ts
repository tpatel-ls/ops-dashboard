// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const addTask = vi.fn<(text: string, options: unknown) => Promise<void>>();

const live = vi.hoisted(() => ({ projects: [] as unknown[] }));
vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () => ({ projects: live.projects, organizations: [] }),
}));
const addTaskToProject = vi.fn<(text: string, project: unknown) => Promise<void>>();
vi.mock('@/lib/tasks', () => ({ addTask, addTaskToProject }));
vi.mock('@/lib/haptics', () => ({ hapticSuccess: vi.fn(), hapticTap: vi.fn() }));
const voice = vi.hoisted(() => ({
  onTranscript: (() => {}) as (text: string) => void,
  error: null as string | null,
}));
vi.mock('@/lib/use-voice-input', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-voice-input')>()),
  useVoiceInput: ({ onTranscript }: { onTranscript: (text: string) => void }) => {
    voice.onTranscript = onTranscript;
    return {
      available: true,
      listening: false,
      transcribing: false,
      error: voice.error,
      toggle: vi.fn(),
    };
  },
}));

const { QuickAdd } = await import('./quick-add');

afterEach(() => {
  cleanup();
  addTask.mockReset();
  addTaskToProject.mockReset();
  live.projects = [];
  voice.error = null;
});

describe('QuickAdd', () => {
  it('adds a voice take to the text already typed instead of replacing it', async () => {
    render(createElement(QuickAdd));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Quick add task' });

    fireEvent.change(input, { target: { value: 'Call Dana about ' } });
    act(() => voice.onTranscript('the invoice'));
    expect(input.value).toBe('Call Dana about the invoice');

    fireEvent.change(input, { target: { value: '' } });
    act(() => voice.onTranscript('Book flights'));
    expect(input.value).toBe('Book flights');
  });

  it('returns focus to the field after a task is saved', async () => {
    render(createElement(QuickAdd));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Quick add task' });
    // Browsers blur a focused input when it becomes disabled for the save;
    // jsdom does not, so the save stands in for that focus loss.
    addTask.mockImplementation(async () => {
      input.blur();
    });

    input.focus();
    fireEvent.change(input, { target: { value: 'Ship spec' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(addTask).toHaveBeenCalledWith('Ship spec', expect.anything());
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('says why a task was refused and keeps the text', async () => {
    render(createElement(QuickAdd));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Quick add task' });
    addTask.mockRejectedValue(new Error('Task title must contain at most 500 characters.'));

    fireEvent.change(input, { target: { value: 'x'.repeat(501) } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not add task. Your text is still available. Task title must contain at most 500 characters.',
    );
    expect(input.value).toBe('x'.repeat(501));
  });

  it('shows the reason on screen and clears it once the text is edited', async () => {
    render(createElement(QuickAdd));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Quick add task' });
    addTask.mockRejectedValue(new Error('Task title must contain at most 500 characters.'));
    fireEvent.change(input, { target: { value: 'x'.repeat(501) } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });
    expect(screen.getByRole('alert').classList.contains('sr-only')).toBe(false);

    fireEvent.change(input, { target: { value: 'Short title' } });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });

  it('hides a dictation error while typing until the microphone is used again', () => {
    voice.error = 'Microphone access was not available.';
    render(createElement(QuickAdd));
    expect(screen.getByRole('alert').textContent).toBe(voice.error);

    fireEvent.change(screen.getByRole('textbox', { name: 'Quick add task' }), {
      target: { value: 'Ship spec' },
    });
    expect(screen.queryByRole('alert')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Start voice capture' }));
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('leaves focus alone when the field was not focused at submit', async () => {
    render(createElement(QuickAdd));
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Quick add task' });
    addTask.mockResolvedValue();

    fireEvent.change(input, { target: { value: 'Ship spec' } });
    await act(async () => {
      fireEvent.submit(input.form!);
    });

    expect(addTask).toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input);
  });

  describe('project picker', () => {
    const launch = { id: 'p1', name: 'Launch', color: '#f80', status: 'active' };

    function openPicker() {
      live.projects = [launch];
      render(createElement(QuickAdd));
      const trigger = screen.getByRole('button', { name: 'Choose a project' });
      fireEvent.click(trigger);
      expect(screen.getByRole('textbox', { name: 'Filter projects' })).toBeTruthy();
      return trigger;
    }

    it('exposes a named dialog of project buttons instead of an empty listbox', () => {
      const trigger = openPicker();

      expect(trigger.getAttribute('aria-haspopup')).toBe('dialog');
      expect(screen.queryByRole('listbox')).toBeNull();
      const dialog = screen.getByRole('dialog', { name: 'Choose project' });
      const group = screen.getByRole('group', { name: 'Projects' });
      expect(dialog.contains(group)).toBe(true);
      expect(group.contains(screen.getByRole('button', { name: 'Launch' }))).toBe(true);
    });

    it('closes on Escape and hands focus back to its button', () => {
      const trigger = openPicker();

      fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter projects' }), {
        key: 'Escape',
      });

      expect(screen.queryByRole('textbox', { name: 'Filter projects' })).toBeNull();
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(trigger);
    });

    it('closes when focus tabs out of it, but not between its own controls', () => {
      openPicker();
      const filter = screen.getByRole('textbox', { name: 'Filter projects' });
      const launchRow = screen.getByRole('button', { name: 'Launch' });

      fireEvent.blur(filter, { relatedTarget: launchRow });
      expect(screen.getByRole('dialog', { name: 'Choose project' })).toBeTruthy();

      fireEvent.blur(launchRow, {
        relatedTarget: screen.getByRole('textbox', { name: 'Quick add task' }),
      });
      expect(screen.queryByRole('dialog', { name: 'Choose project' })).toBeNull();
    });

    async function submitTask(title: string) {
      const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Quick add task' });
      fireEvent.change(input, { target: { value: title } });
      await act(async () => {
        fireEvent.submit(input.form!);
      });
    }

    it('files tasks under the chosen project as it is now', async () => {
      openPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Launch' }));
      const moved = { ...launch, name: 'Launch v2', orgId: 'org-1' };
      live.projects = [moved];

      await submitTask('Write notes');

      expect(addTaskToProject).toHaveBeenCalledWith('Write notes', moved);
      expect(screen.getByRole('button', { name: 'Adding to Launch v2' })).toBeTruthy();
    });

    it('lets go of the chosen project once it is finished', async () => {
      openPicker();
      fireEvent.click(screen.getByRole('button', { name: 'Launch' }));
      live.projects = [{ ...launch, status: 'done' }];

      await submitTask('Write notes');

      expect(addTaskToProject).not.toHaveBeenCalled();
      expect(addTask).toHaveBeenCalledWith('Write notes', {});
      expect(screen.getByRole('button', { name: 'Choose a project' })).toBeTruthy();
    });

    it('moves focus to the task field once a project is chosen', () => {
      openPicker();

      fireEvent.click(screen.getByRole('button', { name: 'Launch' }));

      expect(screen.queryByRole('textbox', { name: 'Filter projects' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Adding to Launch' })).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Quick add task' }));
    });
  });
});
