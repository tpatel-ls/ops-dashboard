// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@ops-dashboard/core';

const softDeleteTask = vi.fn();
let liveTask: Task | null = null;
let liveProjects: Array<Partial<Project>> = [];
const liveQueries = new Set<() => void>();
// Run each live query once, against the in-memory rows below, and again when
// a test calls the function it leaves in `liveQueries`.
vi.mock('dexie-react-hooks', async () => {
  const { useEffect, useState } = await import('react');
  return {
    useLiveQuery: (query: () => Promise<unknown>, deps: unknown[] = []) => {
      const [value, setValue] = useState<unknown>();
      useEffect(() => {
        const run = () => void query().then(setValue);
        liveQueries.add(run);
        run();
        return () => void liveQueries.delete(run);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
      return value;
    },
  };
});
vi.mock('@ops-dashboard/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@ops-dashboard/core')>()),
  getDb: () => ({
    tasks: { get: async () => liveTask },
    projects: { toArray: async () => liveProjects },
    domains: { toArray: async () => [] },
    content: { filter: () => ({ toArray: async () => [] }) },
  }),
}));
vi.mock('@/lib/use-media-query', () => ({ useMediaQuery: () => false }));
vi.mock('@/lib/notifications', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/notifications')>()),
  cancelReminder: vi.fn(),
}));
vi.mock('@/lib/tasks', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tasks')>()),
  setChecklist: vi.fn(),
  setTaskStatus: vi.fn(),
  softDeleteTask,
  updateTask: vi.fn(),
}));

const { DeleteTaskButton, TaskEditDrawer } = await import('./task-edit-drawer');
const { updateTask } = await import('@/lib/tasks');
const { useAppStore } = await import('@/lib/app-store');
const { cancelReminder } = await import('@/lib/notifications');

afterEach(() => {
  cleanup();
  softDeleteTask.mockReset();
  liveTask = null;
  liveProjects = [];
  useAppStore.setState({ editTaskId: null });
});

describe('DeleteTaskButton', () => {
  it('deletes the task and closes the drawer only on a second activation', async () => {
    const onDeleted = vi.fn();
    render(createElement(DeleteTaskButton, { id: 'task-1', onDeleted }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete task' }));
    expect(softDeleteTask).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();

    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Delete task. Activate again to confirm' }),
      ),
    );
    expect(softDeleteTask).toHaveBeenCalledWith('task-1');
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });

  it('reports a delete that fails and keeps the drawer open', async () => {
    softDeleteTask.mockRejectedValue(new Error('Database closed'));
    const onDeleted = vi.fn();
    render(createElement(DeleteTaskButton, { id: 'task-1', onDeleted }));

    fireEvent.click(screen.getByRole('button', { name: 'Delete task' }));
    await act(async () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'Delete task. Activate again to confirm' }),
      ),
    );

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not delete this task. Database closed',
    );
    expect(onDeleted).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete task' })).toBeTruthy();
  });

  it('cancels the pending delete when focus leaves the button', () => {
    const onDeleted = vi.fn();
    render(createElement(DeleteTaskButton, { id: 'task-1', onDeleted }));
    const button = screen.getByRole('button', { name: 'Delete task' });

    fireEvent.click(button);
    fireEvent.blur(button);

    expect(button.textContent).toBe('Delete task');
    fireEvent.click(button);
    expect(softDeleteTask).not.toHaveBeenCalled();
  });
});

describe('TaskEditDrawer pickers', () => {
  it('exposes the selected status, priority, and quick date as pressed', async () => {
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'blocked',
      priority: 3,
      scheduledFor: undefined,
      tags: [],
      reminders: [],
      checklist: [],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    await screen.findByRole('group', { name: 'Task status' });

    const pressed = (group: string) =>
      Array.from(
        screen.getByRole('group', { name: group }).querySelectorAll('[aria-pressed="true"]'),
      ).map((button) => button.textContent);

    expect(pressed('Task status')).toEqual(['blocked']);
    expect(pressed('Task priority')).toEqual(['Critical']);
    expect(pressed('Quick schedule task')).toEqual(['Clear date']);
    expect(screen.getByRole('button', { name: 'todo' }).getAttribute('aria-pressed')).toBe('false');
  });
});

describe('TaskEditDrawer quick dates', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(updateTask).mockReset();
  });

  // A synced row can carry a full timestamp in scheduledFor. The date field
  // was bound to the raw value, which a date input cannot show, so it read as
  // empty and neither quick date was marked even on the task's own day.
  it('shows a timestamp scheduledFor as its local day', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T08:00:00'), toFake: ['Date'] });
    try {
      liveTask = {
        id: 'task-1',
        title: 'Ship it',
        status: 'todo',
        scheduledFor: new Date('2026-11-25T10:00:00').toISOString(),
      } as unknown as Task;
      useAppStore.setState({ editTaskId: 'task-1' });
      render(createElement(TaskEditDrawer));

      const date = (await screen.findByLabelText('Task scheduled date')) as HTMLInputElement;
      expect(date.value).toBe('2026-11-25');
      expect(screen.getByRole('button', { name: 'Today' }).getAttribute('aria-pressed')).toBe(
        'true',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('files "Today" under the new day when the drawer stays open past midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(2026, 10, 17, 23, 59, 30));
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      scheduledFor: '2026-11-17',
      tags: [],
      reminders: [],
      checklist: [],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    await act(() => vi.advanceTimersByTimeAsync(0));
    const quick = () => screen.getByRole('group', { name: 'Quick schedule task' });
    expect(quick().querySelector('[aria-pressed="true"]')?.textContent).toBe('Today');

    await act(() => vi.advanceTimersByTimeAsync(31_000));

    // The task still sits on the 17th, which is now yesterday.
    expect(quick().querySelector('[aria-pressed="true"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(updateTask).toHaveBeenCalledWith(
      'task-1',
      expect.objectContaining({ scheduledFor: '2026-11-18' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(updateTask).toHaveBeenLastCalledWith(
      'task-1',
      expect.objectContaining({ scheduledFor: '2026-11-19' }),
    );
  });
});

describe('TaskEditDrawer outline', () => {
  it('heads each field section under the drawer title', async () => {
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      tags: [],
      reminders: [],
      checklist: [],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    await screen.findByRole('group', { name: 'Task status' });

    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Edit task');
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual([
      'Status',
      'Priority',
      'Schedule',
      'Repeat',
      'Domain',
      'Project',
      'Content',
      'Tags',
      'Reminders',
      'Checklist',
    ]);
  });
});

describe('TaskEditDrawer reminders', () => {
  it('names the reminder each cancel button removes', async () => {
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      reminders: [
        {
          id: 'r1',
          taskId: 'task-1',
          delivered: false,
          triggerAt: new Date('2026-11-10T09:00:00').toISOString(),
        },
        {
          id: 'r2',
          taskId: 'task-1',
          delivered: false,
          triggerAt: new Date('2026-11-11T14:30:00').toISOString(),
        },
      ],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    expect(
      await screen.findByRole('button', { name: 'Cancel reminder: Tue 10 Nov 09:00' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel reminder: Wed 11 Nov 14:30' })).toBeTruthy();
  });

  it('marks a reminder whose time has passed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-10T12:00:00'));
    try {
      liveTask = {
        id: 'task-1',
        title: 'Ship it',
        status: 'todo',
        reminders: [
          {
            id: 'r1',
            taskId: 'task-1',
            delivered: false,
            triggerAt: new Date('2026-11-10T09:00:00').toISOString(),
          },
          {
            id: 'r2',
            taskId: 'task-1',
            delivered: false,
            triggerAt: new Date('2026-11-11T14:30:00').toISOString(),
          },
        ],
      } as unknown as Task;
      useAppStore.setState({ editTaskId: 'task-1' });
      render(createElement(TaskEditDrawer));

      const past = await screen.findByRole('button', { name: 'Cancel reminder: Tue 10 Nov 09:00' });
      const upcoming = screen.getByRole('button', { name: 'Cancel reminder: Wed 11 Nov 14:30' });
      expect(past.parentElement?.textContent).toBe('Tue 10 Nov 09:00 (past)');
      expect(upcoming.parentElement?.textContent).toBe('Wed 11 Nov 14:30');
    } finally {
      vi.useRealTimers();
    }
  });

  it('says reminders will not go off while notifications are not allowed', async () => {
    vi.stubGlobal('Notification', { permission: 'default' });
    try {
      liveTask = {
        id: 'task-1',
        title: 'Ship it',
        status: 'todo',
        reminders: [],
      } as unknown as Task;
      useAppStore.setState({ editTaskId: 'task-1' });
      render(createElement(TaskEditDrawer));
      expect(
        await screen.findByText(
          'Notifications are off on this device, so reminders will not go off here. Turn them on in Settings.',
        ),
      ).toBeTruthy();
      cleanup();

      vi.stubGlobal('Notification', undefined);
      Reflect.deleteProperty(window, 'Notification');
      render(createElement(TaskEditDrawer));
      expect(
        await screen.findByText(
          'This browser cannot show notifications, so reminders will not go off here.',
        ),
      ).toBeTruthy();
      cleanup();

      vi.stubGlobal('Notification', { permission: 'granted' });
      render(createElement(TaskEditDrawer));
      await screen.findByLabelText('Reminder date and time');
      expect(screen.queryByText(/Notifications are off/)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  function taskWithOneReminder(): Task {
    return {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      reminders: [
        {
          id: 'r1',
          taskId: 'task-1',
          delivered: false,
          triggerAt: new Date('2026-11-10T09:00:00').toISOString(),
        },
      ],
    } as unknown as Task;
  }

  it('keeps a reminder scheduled when taking it off the task fails', async () => {
    vi.mocked(updateTask).mockRejectedValueOnce(new Error('Task reminders must be valid.'));
    vi.mocked(cancelReminder).mockClear();
    liveTask = taskWithOneReminder();
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const cancel = await screen.findByRole('button', { name: 'Cancel reminder: Tue 10 Nov 09:00' });
    await act(async () => fireEvent.click(cancel));

    expect(updateTask).toHaveBeenLastCalledWith('task-1', { reminders: [] });
    expect(cancelReminder).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not save that change. Task reminders must be valid.',
    );
  });

  it('says so when a removed reminder could not be unscheduled', async () => {
    vi.mocked(updateTask).mockResolvedValueOnce(undefined);
    vi.mocked(cancelReminder).mockRejectedValueOnce(
      new DOMException('closed', 'DatabaseClosedError'),
    );
    liveTask = taskWithOneReminder();
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const cancel = await screen.findByRole('button', { name: 'Cancel reminder: Tue 10 Nov 09:00' });
    await act(async () => fireEvent.click(cancel));

    expect(cancelReminder).toHaveBeenCalledWith('r1');
    expect(screen.getByRole('alert').textContent).toBe(
      'Removed the reminder, but it may still go off on this device.',
    );
  });
});

describe('TaskEditDrawer unsaved drafts', () => {
  it('saves notes and title typed just before Escape closes the drawer', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo', notes: '' } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const notes = await screen.findByLabelText('Task notes');
    fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Ship it today' } });
    fireEvent.change(notes, { target: { value: 'Check the changelog' } });
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });

    expect(screen.queryByLabelText('Task notes')).toBeNull();
    expect(updateTask).toHaveBeenCalledTimes(1);
    expect(updateTask).toHaveBeenCalledWith('task-1', {
      title: 'Ship it today',
      notes: 'Check the changelog',
    });
  });

  it('does not save a draft again on close after its blur saved it', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo', notes: '' } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const notes = await screen.findByLabelText('Task notes');
    fireEvent.change(notes, { target: { value: 'Check the changelog' } });
    fireEvent.blur(notes);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });

    expect(updateTask).toHaveBeenCalledTimes(1);
    expect(updateTask).toHaveBeenCalledWith('task-1', { notes: 'Check the changelog' });
  });
});

describe('TaskEditDrawer changes from elsewhere', () => {
  async function openThenSync(change: Partial<Task>, edit?: () => void) {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo', notes: 'Old' } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    await screen.findByLabelText('Task title');
    edit?.();
    liveTask = { ...liveTask, ...change };
    await act(async () => liveQueries.forEach((run) => run()));
  }

  it('shows a newer title and notes, and does not save the old ones over them', async () => {
    await openThenSync({ title: 'Ship v2', notes: 'New' });

    const title = screen.getByLabelText<HTMLInputElement>('Task title');
    const notes = screen.getByLabelText<HTMLTextAreaElement>('Task notes');
    expect([title.value, notes.value]).toEqual(['Ship v2', 'New']);
    fireEvent.blur(title);
    fireEvent.blur(notes);
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(updateTask).not.toHaveBeenCalled();
  });

  it('keeps an edit in progress when the same field changes elsewhere', async () => {
    await openThenSync({ title: 'Ship v2' }, () =>
      fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Ship today' } }),
    );

    const title = screen.getByLabelText<HTMLInputElement>('Task title');
    expect(title.value).toBe('Ship today');
    await act(async () => fireEvent.blur(title));
    expect(updateTask).toHaveBeenCalledWith('task-1', { title: 'Ship today' });
  });
});

describe('TaskEditDrawer times', () => {
  it('schedules an unscheduled task on the day its new start time is placed', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T08:00:00'), toFake: ['Date'] });
    try {
      vi.mocked(updateTask).mockClear();
      vi.mocked(updateTask).mockResolvedValue(undefined as never);
      liveTask = { id: 'task-1', title: 'Ship it', status: 'todo' } as unknown as Task;
      useAppStore.setState({ editTaskId: 'task-1' });
      render(createElement(TaskEditDrawer));

      await screen.findByLabelText('Task notes');
      const [start, end] = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="time"]'),
      );
      fireEvent.change(start!, { target: { value: '14:00' } });
      expect(updateTask).toHaveBeenLastCalledWith('task-1', {
        startAt: new Date('2026-11-25T14:00:00').toISOString(),
        scheduledFor: '2026-11-25',
      });

      fireEvent.change(end!, { target: { value: '15:00' } });
      expect(updateTask).toHaveBeenLastCalledWith('task-1', {
        endAt: new Date('2026-11-25T15:00:00').toISOString(),
        scheduledFor: '2026-11-25',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the scheduled day of a task that already has one', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      scheduledFor: '2026-12-02',
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    await screen.findByLabelText('Task notes');
    const [start] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="time"]'));
    fireEvent.change(start!, { target: { value: '09:30' } });
    expect(updateTask).toHaveBeenLastCalledWith('task-1', {
      startAt: new Date('2026-12-02T09:30:00').toISOString(),
    });
  });
  // "Clear date" keeps the time block, so an unscheduled task can still start
  // on another day. Its times were put on today: a new end landed a day
  // before the start and was refused, and a new start moved the block.
  it('keeps an unscheduled time block on its own day', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T08:00:00'), toFake: ['Date'] });
    try {
      vi.mocked(updateTask).mockClear();
      vi.mocked(updateTask).mockResolvedValue(undefined as never);
      liveTask = {
        id: 'task-1',
        title: 'Ship it',
        status: 'todo',
        startAt: new Date('2026-11-26T15:00:00').toISOString(),
      } as unknown as Task;
      useAppStore.setState({ editTaskId: 'task-1' });
      render(createElement(TaskEditDrawer));

      await screen.findByLabelText('Task notes');
      const [start, end] = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="time"]'),
      );
      fireEvent.change(end!, { target: { value: '16:00' } });
      expect(updateTask).toHaveBeenLastCalledWith('task-1', {
        endAt: new Date('2026-11-26T16:00:00').toISOString(),
        scheduledFor: '2026-11-26',
      });

      fireEvent.change(start!, { target: { value: '14:00' } });
      expect(updateTask).toHaveBeenLastCalledWith('task-1', {
        startAt: new Date('2026-11-26T14:00:00').toISOString(),
        scheduledFor: '2026-11-26',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  // Synced rows can carry a timestamp in scheduledFor. Building
  // `${scheduledFor}T09:30:00` from one made an Invalid Date, and toISOString
  // threw inside the change handler, so the time was never saved.
  it('reads a timestamp scheduledFor as its local day', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      scheduledFor: new Date('2026-12-02T10:00:00').toISOString(),
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    await screen.findByLabelText('Task notes');
    const [start] = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="time"]'));
    fireEvent.change(start!, { target: { value: '09:30' } });
    expect(updateTask).toHaveBeenLastCalledWith('task-1', {
      startAt: new Date('2026-12-02T09:30:00').toISOString(),
    });
  });
});

describe('TaskEditDrawer repeat', () => {
  it('shows a yearly rule and lets it be cleared', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = {
      id: 'task-1',
      title: 'Renew passport',
      status: 'todo',
      recurrence: { freq: 'yearly', interval: 1 },
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const picker = (await screen.findByLabelText('Repeat')) as HTMLSelectElement;
    expect(picker.selectedOptions[0]?.textContent).toBe('Yearly');
    fireEvent.change(picker, { target: { value: 'none' } });

    expect(updateTask).toHaveBeenCalledWith('task-1', { recurrence: undefined });
  });
});

describe('TaskEditDrawer repeat detail', () => {
  it('describes a rule the frequency alone does not cover', async () => {
    liveTask = {
      id: 'task-1',
      title: 'Physio exercises',
      status: 'todo',
      recurrence: { freq: 'weekly', interval: 2, byDay: ['WE', 'MO'], endsOn: '2031-01-31' },
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const picker = await screen.findByLabelText('Repeat');
    const detail = document.getElementById(picker.getAttribute('aria-describedby') ?? '');
    expect(detail?.textContent).toBe('Every 2 weeks on Mon, Wed · until Jan 31, 2031');
  });
});

describe('TaskEditDrawer repeat changes', () => {
  it('keeps the end of a limited series when its frequency changes', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveTask = {
      id: 'task-1',
      title: 'Physio exercises',
      status: 'todo',
      recurrence: { freq: 'weekly', interval: 2, byDay: ['MO'], endsOn: '2027-01-31', count: 6 },
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    fireEvent.change(await screen.findByLabelText('Repeat'), { target: { value: 'daily' } });

    expect(updateTask).toHaveBeenCalledWith('task-1', {
      recurrence: { freq: 'daily', interval: 1, endsOn: '2027-01-31', count: 6 },
    });
  });
});

describe('TaskEditDrawer links', () => {
  it('clears the project and its org lane with values updateTask accepts', async () => {
    vi.mocked(updateTask).mockClear();
    vi.mocked(updateTask).mockResolvedValue(undefined as never);
    liveProjects = [{ id: 'project-1', name: 'Launch', orgId: 'org-1' }];
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      projectId: 'project-1',
      orgId: 'org-1',
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const picker = await screen.findByLabelText('Project');
    await screen.findByRole('option', { name: 'Launch' });
    fireEvent.change(picker, { target: { value: '' } });

    // updateTask rejects a null reference ("Task references must be valid.").
    expect(updateTask).toHaveBeenCalledWith('task-1', {
      projectId: undefined,
      orgId: undefined,
    });
  });

  it('keeps showing a project the task still belongs to after it was archived', async () => {
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo', projectId: 'old' } as Task;
    liveProjects = [
      { id: 'live', name: 'Launch' },
      { id: 'old', name: 'Retired', archivedAt: '2026-10-01T00:00:00.000Z' },
      { id: 'gone', name: 'Other', archivedAt: '2026-10-01T00:00:00.000Z' },
    ];
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const select = (await screen.findByRole('combobox', { name: 'Project' })) as HTMLSelectElement;
    await vi.waitFor(() => expect(select.options).toHaveLength(3));
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      'No project',
      'Launch',
      'Retired (archived)',
    ]);
    expect(select.value).toBe('old');
  });
});

describe('TaskEditDrawer save errors', () => {
  it('reports an edit the task validator rejects instead of dropping it silently', async () => {
    const tasks = await import('@/lib/tasks');
    const actual = await vi.importActual<typeof import('@/lib/tasks')>('@/lib/tasks');
    vi.mocked(tasks.updateTask).mockImplementationOnce(actual.updateTask);
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      scheduledFor: '2026-11-03',
      startAt: new Date('2026-11-03T10:00:00').toISOString(),
    } as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    fireEvent.change(await screen.findByLabelText('End'), { target: { value: '09:00' } });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save that change. Task end time must be after its start time.',
    );
  });

  it('keeps a database failure to the generic message instead of its technical text', async () => {
    const tasks = await import('@/lib/tasks');
    vi.mocked(tasks.updateTask).mockRejectedValueOnce(
      new DOMException('Encountered full disk while opening backing store', 'QuotaExceededError'),
    );
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo' } as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    fireEvent.change(await screen.findByLabelText('Estimate (m)'), { target: { value: '30' } });

    expect((await screen.findByRole('alert')).textContent).toBe('Could not save that change.');
  });

  it('shows the focus time recorded on the task', async () => {
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo', actualMinutes: 95 } as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    expect(await screen.findByText('Focused for 1h 35m')).toBeTruthy();
  });

  it('names the estimate field when it rejects a fractional estimate', async () => {
    const tasks = await import('@/lib/tasks');
    const actual = await vi.importActual<typeof import('@/lib/tasks')>('@/lib/tasks');
    vi.mocked(tasks.updateTask).mockImplementationOnce(actual.updateTask);
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo' } as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    fireEvent.change(await screen.findByLabelText('Estimate (m)'), { target: { value: '1.5' } });

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not save that change. Task estimate must be a whole number of minutes, 0 or more.',
    );
  });

  it('keeps a checklist step the validator rejects in its field', async () => {
    const tasks = await import('@/lib/tasks');
    const actual = await vi.importActual<typeof import('@/lib/tasks')>('@/lib/tasks');
    vi.mocked(tasks.updateTask).mockImplementationOnce(actual.updateTask);
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo', checklist: [] } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    const step = 'x'.repeat(501);
    const field = (await screen.findByLabelText('New checklist step')) as HTMLInputElement;

    fireEvent.change(field, { target: { value: step } });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect((await screen.findByRole('alert')).textContent).toMatch(/^Could not save that change\./);
    expect(field.value).toBe(step);
  });

  it('reports a checklist step toggle or removal that fails', async () => {
    const tasks = await import('@/lib/tasks');
    vi.mocked(tasks.updateTask).mockRejectedValue(new DOMException('Quota', 'QuotaExceededError'));
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'todo',
      checklist: [{ id: 'c-1', text: 'Write notes', done: false }],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const toggle = await screen.findByRole('button', { name: 'Complete Write notes' });
    await act(async () => fireEvent.click(toggle));
    expect(screen.getByRole('alert').textContent).toBe('Could not save that change.');
    expect(tasks.updateTask).toHaveBeenLastCalledWith('task-1', {
      checklist: [{ id: 'c-1', text: 'Write notes', done: true }],
    });

    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Remove Write notes' })),
    );
    expect(tasks.updateTask).toHaveBeenLastCalledWith('task-1', { checklist: [] });
    expect(screen.getByRole('alert').textContent).toBe('Could not save that change.');
    vi.mocked(tasks.updateTask).mockReset();
  });

  it('says why a reminder could not be added and keeps the chosen time', async () => {
    liveTask = {
      id: 'task-1',
      title: 'Ship it',
      status: 'done',
      reminders: [],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    const field = (await screen.findByLabelText('Reminder date and time')) as HTMLInputElement;

    fireEvent.change(field, { target: { value: '2026-11-10T09:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add reminder' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not add this reminder. Task is not available for reminders.',
    );
    expect(field.value).toBe('2026-11-10T09:00');
  });
});

describe('TaskEditDrawer status changes', () => {
  it('says when Complete fails instead of leaving the task open with nothing said', async () => {
    const tasks = await import('@/lib/tasks');
    vi.mocked(tasks.setTaskStatus).mockRejectedValueOnce(
      new DOMException('Quota', 'QuotaExceededError'),
    );
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo' } as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const complete = await screen.findByRole('button', { name: 'Complete' });
    await act(async () => fireEvent.click(complete));

    expect(screen.getByRole('alert').textContent).toBe('Could not complete this task.');
  });

  it('says when a status button fails, with the reason', async () => {
    const tasks = await import('@/lib/tasks');
    vi.mocked(tasks.setTaskStatus).mockRejectedValueOnce(new Error('Task status must be valid.'));
    liveTask = { id: 'task-1', title: 'Ship it', status: 'todo' } as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    const group = await screen.findByRole('group', { name: 'Task status' });
    const doing = Array.from(group.querySelectorAll('button')).find(
      (button) => button.textContent === 'doing',
    )!;
    await act(async () => fireEvent.click(doing));

    expect(screen.getByRole('alert').textContent).toBe(
      'Could not change the status. Task status must be valid.',
    );
  });
});

describe('TaskEditDrawer checklist step edit', () => {
  it('corrects a step in place and keeps the others', async () => {
    const pack = { id: 'c1', text: 'Pakc bags', done: true };
    const book = { id: 'c2', text: 'Book taxi', done: false };
    vi.mocked(updateTask).mockReset();
    liveTask = {
      id: 'task-1',
      title: 'Trip',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [pack, book],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    fireEvent.click(await screen.findByRole('button', { name: 'Edit step: Pakc bags' }));
    const field = screen.getByLabelText('Checklist step');
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'Pack bags' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(updateTask).toHaveBeenCalledWith('task-1', {
      checklist: [{ ...pack, text: 'Pack bags' }, book],
    });
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Edit step: Pakc bags' }),
    );
  });

  it('closes only the step form on Escape', async () => {
    liveTask = {
      id: 'task-1',
      title: 'Trip',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [{ id: 'c1', text: 'Pack bags', done: false }],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));

    fireEvent.click(await screen.findByRole('button', { name: 'Edit step: Pack bags' }));
    fireEvent.keyDown(screen.getByLabelText('Checklist step'), { key: 'Escape' });

    expect(screen.queryByLabelText('Checklist step')).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('TaskEditDrawer removals', () => {
  it('keep focus in the drawer when a tag or step takes its button away', async () => {
    const step = (id: string, text: string) => ({ id, text, done: false });
    vi.mocked(updateTask).mockReset();
    vi.mocked(updateTask).mockImplementation(async (_id, patch) => {
      liveTask = { ...liveTask!, ...patch };
      for (const run of liveQueries) run();
    });
    liveTask = {
      id: 'task-1',
      title: 'Trip',
      status: 'todo',
      priority: 0,
      tags: ['home'],
      reminders: [],
      checklist: [step('c1', 'Pack bags'), step('c2', 'Book taxi')],
    } as unknown as Task;
    useAppStore.setState({ editTaskId: 'task-1' });
    render(createElement(TaskEditDrawer));
    const remove = async (name: string) => {
      const button = await screen.findByRole('button', { name });
      button.focus();
      await act(async () => {
        fireEvent.click(button);
      });
      await vi.waitFor(() => expect(screen.queryByRole('button', { name })).toBeNull());
    };

    try {
      await remove('Remove Pack bags');
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Remove Book taxi' }));

      // The last tag has no neighbour, so focus stays on the drawer's content.
      await remove('Remove tag home');
      expect(document.activeElement).not.toBe(document.body);
      expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    } finally {
      vi.mocked(updateTask).mockReset();
    }
  });
});
