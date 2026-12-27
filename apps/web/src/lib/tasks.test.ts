import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project, Task } from '@ops-dashboard/core';

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  last: vi.fn(),
  put: vi.fn(),
  bulkPutReminders: vi.fn(),
  enqueueOp: vi.fn(),
  sameDay: vi.fn(async (): Promise<Task[]> => []),
}));

vi.mock('@ops-dashboard/core', async () => {
  const actual = await vi.importActual<typeof import('@ops-dashboard/core')>('@ops-dashboard/core');
  return {
    ...actual,
    getDb: () => ({
      tasks: {
        get: mocks.get,
        put: mocks.put,
        orderBy: () => ({ last: mocks.last }),
        where: () => ({ equals: () => ({ toArray: mocks.sameDay }) }),
      },
      reminders: { bulkPut: mocks.bulkPutReminders },
    }),
    getDeviceId: () => 'device-test',
    newId: () => 'task-test',
  };
});

vi.mock('./sync-queue', () => ({ enqueueOp: mocks.enqueueOp }));

import {
  addTask,
  addTaskToProject,
  availableTask,
  projectRecurringReminders,
  rescheduleTask,
  safeChecklistItems,
  safeTaskReminders,
  setChecklist,
  setTaskStatus,
  softDeleteTask,
  updateTask,
} from './tasks';

describe('availableTask', () => {
  it('filters malformed synced checklist and reminder collections', () => {
    expect(safeChecklistItems(null)).toEqual([]);
    expect(
      safeChecklistItems([
        { id: 'item', text: 'Test', done: false },
        { id: 'bad' },
        { id: ' ', text: 'Blank id', done: false },
        { id: 'duplicate', text: 'First', done: false },
        { id: 'duplicate', text: 'Second', done: true },
      ]),
    ).toEqual([
      { id: 'item', text: 'Test', done: false },
      { id: 'duplicate', text: 'First', done: false },
    ]);
    expect(
      safeChecklistItems([
        { id: 'i'.repeat(129), text: 'Too long', done: false },
        { id: 'long-text', text: 'x'.repeat(501), done: false },
        { id: 'valid', text: 'Valid', done: false },
      ]),
    ).toEqual([{ id: 'valid', text: 'Valid', done: false }]);
    expect(
      safeChecklistItems(
        Array.from({ length: 101 }, (_, index) => ({
          id: `item-${index}`,
          text: 'Valid',
          done: false,
        })),
      ),
    ).toHaveLength(100);
    expect(
      safeTaskReminders([
        { id: 'reminder', taskId: 'task', triggerAt: '2026-08-01T09:00:00Z', delivered: false },
        { id: 'bad', delivered: 'no' },
        { id: 'invalid-date', taskId: 'task', triggerAt: 'not-a-date', delivered: false },
        { id: ' ', taskId: 'task', triggerAt: '2026-08-01T09:00:00Z', delivered: false },
        { id: 'reminder', taskId: 'task', triggerAt: '2026-08-01T09:00:00Z', delivered: true },
        {
          id: 'bad-offset',
          taskId: 'task',
          triggerAt: '2026-08-01T09:00:00Z',
          delivered: false,
          offsetMinutes: 1.5,
        },
        {
          id: 'x'.repeat(129),
          taskId: 'task',
          triggerAt: '2026-08-01T09:00:00Z',
          delivered: false,
        },
      ]),
    ).toEqual([
      { id: 'reminder', taskId: 'task', triggerAt: '2026-08-01T09:00:00Z', delivered: false },
    ]);
    expect(
      safeTaskReminders(
        Array.from({ length: 101 }, (_, index) => ({
          id: `reminder-${index}`,
          taskId: 'task',
          triggerAt: '2026-08-01T09:00:00Z',
          delivered: false,
        })),
      ),
    ).toHaveLength(100);
  });

  it('maps missing and deleted tasks to a resolved not-found state', () => {
    expect(availableTask(undefined)).toBeNull();
    expect(
      availableTask({ id: 'deleted', deletedAt: '2026-08-01T12:00:00.000Z' } as never),
    ).toBeNull();
  });
});

describe('addTask', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.last.mockResolvedValue({ order: 3 });
  });

  it('rejects a blank title before opening the database', async () => {
    await expect(addTask('   ')).rejects.toThrow('Task title is required');
    expect(mocks.last).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('rejects oversized titles before opening the database', async () => {
    await expect(addTask('x'.repeat(501))).rejects.toThrow(
      'Task title must contain at most 500 characters',
    );
    expect(mocks.last).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('does not let creation overrides replace identity or sync metadata', async () => {
    const task = await addTask('Created task', {
      id: 'wrong-id',
      title: 'Wrong title',
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
      version: 99,
      deviceId: 'wrong-device',
      deletedAt: '2000-01-01T00:00:00.000Z',
    });

    expect(task).toMatchObject({
      id: 'task-test',
      title: 'Created task',
      version: 1,
      deviceId: 'device-test',
    });
    expect(task.deletedAt).toBeUndefined();
    expect(task.createdAt).not.toBe('2000-01-01T00:00:00.000Z');
  });

  it('recovers when the last stored task has a malformed order', async () => {
    mocks.last.mockResolvedValue({ order: Number.POSITIVE_INFINITY });

    await expect(addTask('Ordered task')).resolves.toMatchObject({ order: 1 });
  });

  it('normalizes non-integer task order values by resequencing to the start', async () => {
    mocks.last.mockResolvedValue({ order: 7.5 });

    await expect(addTask('Ordered task')).resolves.toMatchObject({ order: 1 });
  });

  it('rejects malformed creation overrides before opening the database', async () => {
    for (const overrides of [
      { scheduledFor: '2026-02-30' },
      { dueAt: 'not-a-date' },
      { estimateMinutes: -1 },
      { order: Number.NaN },
      { status: 'missing' as Task['status'] },
      { priority: 9 as Task['priority'] },
      { tags: [42] as never },
      { checklist: [{ id: '', text: 'Step', done: false }] },
    ] satisfies Partial<Task>[]) {
      mocks.last.mockClear();
      await expect(addTask('Invalid task', overrides)).rejects.toThrow();
      expect(mocks.last).not.toHaveBeenCalled();
    }
  });

  it('rejects non-string date overrides with a validation error', async () => {
    for (const [key, value] of [
      ['startAt', 42],
      ['endAt', null],
      ['dueAt', { value: '2026-08-21' }],
    ] as const) {
      await expect(addTask('Invalid date type', { [key]: value } as never)).rejects.toThrow(
        `Task ${key} must be a valid date.`,
      );
    }
    expect(mocks.last).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('rejects a time block that ends before it starts', async () => {
    await expect(
      addTask('Invalid block', {
        startAt: '2026-08-21T15:00:00.000Z',
        endAt: '2026-08-21T14:00:00.000Z',
      }),
    ).rejects.toThrow('Task end time must be after its start time');
    expect(mocks.last).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('rejects recurrence windows that end before the first occurrence', async () => {
    await expect(
      addTask('Invalid recurrence', {
        scheduledFor: '2026-08-20',
        recurrence: { freq: 'daily', interval: 1, endsOn: '2026-08-19' },
      }),
    ).rejects.toThrow('Task recurrence end date cannot precede its first occurrence');
    expect(mocks.last).not.toHaveBeenCalled();
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('normalizes Unicode emoji title length by characters', async () => {
    await expect(addTask('😀'.repeat(500))).resolves.toMatchObject({ title: '😀'.repeat(500) });
  });

  it('rejects a title that exceeds the Unicode character limit', async () => {
    await expect(addTask('😀'.repeat(501))).rejects.toThrow(
      'Task title must contain at most 500 characters',
    );
    expect(mocks.last).not.toHaveBeenCalled();
  });

  it('trims task titles before persistence', async () => {
    await expect(addTask('  Trim me  ')).resolves.toMatchObject({ title: 'Trim me' });
  });

  it('keeps a time typed in the title on the day the caller picked', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 20, 9, 0));
    try {
      const task = await addTask('Call Bob at 3pm', { scheduledFor: '2026-11-21' });
      expect(task).toMatchObject({
        title: 'Call Bob',
        scheduledFor: '2026-11-21',
        startAt: new Date(2026, 10, 21, 15, 0).toISOString(),
        dueAt: new Date(2026, 10, 21, 15, 0).toISOString(),
      });

      const block = await addTask('Workshop 2pm-4pm', { scheduledFor: '2026-11-24' });
      expect(block).toMatchObject({
        startAt: new Date(2026, 10, 24, 14, 0).toISOString(),
        endAt: new Date(2026, 10, 24, 16, 0).toISOString(),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves an explicit start time from the caller alone', async () => {
    const startAt = '2026-11-25T18:00:00.000Z';
    const task = await addTask('Call Bob at 3pm', { scheduledFor: '2026-11-25', startAt });
    expect(task.startAt).toBe(startAt);
  });

  it('stamps completedAt on a task created as done', async () => {
    const done = await addTask('Shipped release', { status: 'done' });
    expect(done.completedAt).toBe(done.createdAt);

    const completedAt = '2026-11-19T15:00:00.000Z';
    await expect(addTask('Logged', { status: 'done', completedAt })).resolves.toMatchObject({
      completedAt,
    });
    await expect(addTask('Open', { status: 'todo' })).resolves.not.toHaveProperty('completedAt');
  });

  it('rejects a non-finite task order', async () => {
    await expect(addTask('Invalid order', { order: Number.POSITIVE_INFINITY })).rejects.toThrow(
      'Task order must be finite',
    );
    expect(mocks.last).not.toHaveBeenCalled();
  });
});

describe('addTaskToProject', () => {
  it('keeps capture metadata while enforcing the project context', async () => {
    mocks.last.mockResolvedValue({ order: 3 });

    const task = await addTaskToProject(
      'Prepare launch',
      {
        id: 'project-1',
        domainId: 'domain-1',
        orgId: 'org-1',
      } as Project,
      {
        priority: 3,
        tags: ['launch'],
        notes: 'Confirm the final checklist',
        projectId: 'wrong-project',
      },
    );

    expect(task).toMatchObject({
      projectId: 'project-1',
      domainId: 'domain-1',
      orgId: 'org-1',
      priority: 3,
      tags: ['launch'],
      notes: 'Confirm the final checklist',
      order: 4,
    });
  });
});

describe('updateTask', () => {
  beforeEach(() => {
    mocks.get.mockReset().mockResolvedValue({
      id: 'task-1',
      title: 'Original',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 1,
      createdAt: '2026-07-01T12:00:00.000Z',
      updatedAt: '2026-07-02T12:00:00.000Z',
      version: 4,
      deviceId: 'device-original',
    } satisfies Task);
    mocks.put.mockReset();
    mocks.enqueueOp.mockReset();
  });

  it('does not let callers replace immutable sync metadata', async () => {
    await updateTask('task-1', {
      id: 'task-other',
      title: 'Updated',
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
      version: 99,
      deviceId: 'device-other',
      deletedAt: '2000-01-01T00:00:00.000Z',
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'task-1',
        title: 'Updated',
        createdAt: '2026-07-01T12:00:00.000Z',
        version: 5,
        deviceId: 'device-original',
      }),
    );
    expect(mocks.put.mock.calls[0]?.[0]).not.toHaveProperty('deletedAt');
    expect(mocks.enqueueOp).toHaveBeenCalledWith(expect.objectContaining({ recordId: 'task-1' }));
  });

  it('normalizes titles and rejects malformed editable fields', async () => {
    await updateTask('task-1', { title: '  Updated title  ' });
    expect(mocks.put).toHaveBeenCalledWith(expect.objectContaining({ title: 'Updated title' }));

    for (const patch of [
      { title: '   ' },
      { title: 'x'.repeat(501) },
      { scheduledFor: '2026-02-30' },
      { dueAt: 'not-a-date' },
      { estimateMinutes: -1 },
      { actualMinutes: 1.5 },
      { estimateMinutes: Number.MAX_SAFE_INTEGER + 1 },
      { order: Number.NaN },
      { status: 'missing' as Task['status'] },
      { priority: 4 as Task['priority'] },
      { starred: 'yes' as never },
      { notes: 42 as never },
      { projectId: 42 as never },
    ] satisfies Partial<Task>[]) {
      mocks.put.mockClear();
      await expect(updateTask('task-1', patch)).rejects.toThrow();
      expect(mocks.put).not.toHaveBeenCalled();
    }
  });

  it('rejects updates that invert the recurrence window', async () => {
    await expect(
      updateTask('task-1', {
        scheduledFor: '2026-08-20',
        recurrence: { freq: 'weekly', interval: 1, endsOn: '2026-08-19' },
      }),
    ).rejects.toThrow('Task recurrence end date cannot precede its first occurrence');
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('reads a synced timestamp recurrence end as its local day', async () => {
    const stored = await mocks.get();
    const endingOn = (endsOn: Date) =>
      mocks.get.mockResolvedValue({
        ...stored,
        recurrence: { freq: 'daily', interval: 1, endsOn: endsOn.toISOString() },
      });

    // Late on the 19th locally: the 20th is past the end, whatever the UTC date says.
    endingOn(new Date(2026, 7, 19, 23, 30));
    await expect(updateTask('task-1', { scheduledFor: '2026-08-20' })).rejects.toThrow(
      'Task recurrence end date cannot precede its first occurrence',
    );

    // Just after midnight on the 20th locally: the 20th is the last day, not past it.
    endingOn(new Date(2026, 7, 20, 0, 30));
    await expect(updateTask('task-1', { scheduledFor: '2026-08-20' })).resolves.toBeUndefined();
    expect(mocks.put).toHaveBeenCalledTimes(1);
  });

  it('still edits a synced task whose repeat ends before its day', async () => {
    mocks.get.mockResolvedValue({
      ...(await mocks.get()),
      scheduledFor: '2026-08-20',
      recurrence: { freq: 'daily', interval: 1, endsOn: '2026-08-10' },
    });

    await updateTask('task-1', { title: 'Renamed' });
    expect(mocks.put).toHaveBeenCalledWith(expect.objectContaining({ title: 'Renamed' }));

    await expect(updateTask('task-1', { scheduledFor: '2026-08-21' })).rejects.toThrow(
      'Task recurrence end date cannot precede its first occurrence',
    );
  });

  it('normalizes optional notes and relationship identifiers', async () => {
    await updateTask('task-1', {
      notes: '  Confirm the owner  ',
      projectId: '  project-1  ',
      orgId: '   ',
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        notes: 'Confirm the owner',
        projectId: 'project-1',
        orgId: undefined,
      }),
    );
  });

  it('canonicalizes task planning timestamps', async () => {
    await updateTask('task-1', {
      startAt: '2026-08-21T09:00:00-05:00',
      endAt: '2026-08-21T10:00:00-05:00',
      dueAt: '2026-08-21T17:00:00-05:00',
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        startAt: '2026-08-21T14:00:00.000Z',
        endAt: '2026-08-21T15:00:00.000Z',
        dueAt: '2026-08-21T22:00:00.000Z',
      }),
    );
  });

  it('validates time block edits against the stored start time', async () => {
    mocks.get.mockResolvedValue({
      id: 'task-1',
      title: 'Original',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 1,
      startAt: '2026-08-21T15:00:00.000Z',
      createdAt: '2026-07-01T12:00:00.000Z',
      updatedAt: '2026-07-02T12:00:00.000Z',
      version: 4,
      deviceId: 'device-original',
    } satisfies Task);

    await expect(updateTask('task-1', { endAt: '2026-08-21T14:00:00.000Z' })).rejects.toThrow(
      'Task end time must be after its start time',
    );
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('does not write or enqueue an update that changes nothing', async () => {
    await updateTask('task-1', {
      title: ' Original ',
      status: 'todo',
      priority: 0,
      notes: undefined,
    });

    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.enqueueOp).not.toHaveBeenCalled();
  });

  it('normalizes task tags and checklist items', async () => {
    await updateTask('task-1', {
      tags: [' launch ', 'launch', ' '],
      checklist: [{ id: ' step-1 ', text: ' Confirm owner ', done: false }],
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        tags: ['launch'],
        checklist: [{ id: 'step-1', text: 'Confirm owner', done: false }],
      }),
    );
  });

  it('rejects malformed task collections', async () => {
    for (const patch of [
      { tags: [null] as never },
      { checklist: [null] as never },
      { checklist: [{ id: 'step-1', text: '   ', done: false }] },
      {
        checklist: [
          { id: 'step-1', text: 'First', done: false },
          { id: ' step-1 ', text: 'Second', done: true },
        ],
      },
    ] satisfies Partial<Task>[]) {
      mocks.put.mockClear();
      await expect(updateTask('task-1', patch)).rejects.toThrow();
      expect(mocks.put).not.toHaveBeenCalled();
    }
  });

  it('normalizes supported recurrence rules', async () => {
    await updateTask('task-1', {
      recurrence: {
        freq: 'weekly',
        interval: 2,
        byDay: ['MO', 'FR', 'MO'],
        endsOn: '2026-12-31',
        count: 8,
      },
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        recurrence: {
          freq: 'weekly',
          interval: 2,
          byDay: ['MO', 'FR'],
          endsOn: '2026-12-31',
          count: 8,
        },
      }),
    );
  });

  it('keeps the series day a month-end recurrence records', async () => {
    await updateTask('task-1', { recurrence: { freq: 'monthly', interval: 1, monthDay: 31 } });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({ recurrence: { freq: 'monthly', interval: 1, monthDay: 31 } }),
    );
  });

  it('rejects malformed recurrence rules', async () => {
    for (const recurrence of [
      null,
      { freq: 'hourly', interval: 1 },
      { freq: 'daily', interval: 0 },
      { freq: 'weekly', interval: 1, byDay: ['XX'] },
      { freq: 'monthly', interval: 1, endsOn: '2026-02-30' },
      { freq: 'yearly', interval: 1, count: 0 },
      { freq: 'monthly', interval: 1, monthDay: 0 },
      { freq: 'monthly', interval: 1, monthDay: 31.5 },
    ]) {
      mocks.put.mockClear();
      await expect(updateTask('task-1', { recurrence } as never)).rejects.toThrow();
      expect(mocks.put).not.toHaveBeenCalled();
    }
  });

  it('normalizes task reminder metadata', async () => {
    await updateTask('task-1', {
      reminders: [
        {
          id: ' reminder-1 ',
          taskId: ' task-1 ',
          triggerAt: '2026-08-18T09:00:00-05:00',
          delivered: false,
          offsetMinutes: 15,
        },
      ],
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        reminders: [
          {
            id: 'reminder-1',
            taskId: 'task-1',
            triggerAt: '2026-08-18T14:00:00.000Z',
            delivered: false,
            offsetMinutes: 15,
          },
        ],
      }),
    );
  });

  it('bounds embedded reminder identifiers like other task references', async () => {
    await expect(
      updateTask('task-1', {
        reminders: [
          {
            id: 'r'.repeat(129),
            taskId: 'task-1',
            triggerAt: '2026-08-18T09:00:00.000Z',
            delivered: false,
          },
        ],
      }),
    ).rejects.toThrow('Task reminders must be valid.');
    expect(mocks.put).not.toHaveBeenCalled();
  });

  it('reattaches reminder metadata to the task being updated', async () => {
    await updateTask('task-1', {
      reminders: [
        {
          id: 'reminder-1',
          taskId: 'different-task',
          triggerAt: '2026-08-18T14:00:00.000Z',
          delivered: false,
        },
      ],
    });

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({
        reminders: [expect.objectContaining({ taskId: 'task-1' })],
      }),
    );
  });

  it('rejects malformed task reminders', async () => {
    for (const reminders of [
      null,
      [null],
      [{ id: '', taskId: 'task-1', triggerAt: '2026-08-18T14:00:00Z', delivered: false }],
      [{ id: 'r1', taskId: 'task-1', triggerAt: 'invalid', delivered: false }],
      [
        {
          id: 'r1',
          taskId: 'task-1',
          triggerAt: '2026-08-18T14:00:00Z',
          delivered: false,
          offsetMinutes: 1.5,
        },
      ],
      [
        { id: 'r1', taskId: 'task-1', triggerAt: '2026-08-18T14:00:00Z', delivered: false },
        { id: ' r1 ', taskId: 'task-1', triggerAt: '2026-08-18T15:00:00Z', delivered: true },
      ],
    ]) {
      mocks.put.mockClear();
      await expect(updateTask('task-1', { reminders } as never)).rejects.toThrow();
      expect(mocks.put).not.toHaveBeenCalled();
    }
  });
});

describe('setTaskStatus', () => {
  it('rejects an unsupported runtime status before reading the task', async () => {
    vi.clearAllMocks();

    await expect(setTaskStatus('task-1', 'missing' as Task['status'])).rejects.toThrow(
      'Task status must be valid',
    );
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('does not duplicate work when the task already has that status', async () => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue({
      id: 'task-1',
      title: 'Recurring task',
      status: 'done',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      completedAt: '2026-08-01T12:00:00.000Z',
      createdAt: '2026-07-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 5,
      deviceId: 'device-original',
    } satisfies Task);

    await setTaskStatus('task-1', 'done');

    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.enqueueOp).not.toHaveBeenCalled();
  });

  it('repairs a malformed version while changing status', async () => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue({
      id: 'task-1',
      title: 'Imported task',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 1,
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: 'not-a-date',
      version: Number.NaN,
      deviceId: 'device-original',
    } satisfies Task);

    await setTaskStatus('task-1', 'doing');

    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'doing', version: 1 }),
    );
  });

  it('moves reminders onto the next recurring task', async () => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue({
      id: 'task-1',
      title: 'Daily planning',
      status: 'todo',
      priority: 0,
      scheduledFor: '2026-08-01',
      tags: [],
      reminders: [
        {
          id: 'reminder-old',
          taskId: 'task-1',
          triggerAt: '2026-08-01T13:00:00.000Z',
          delivered: true,
        },
      ],
      checklist: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'device-original',
    } satisfies Task);
    mocks.last.mockResolvedValue({ order: 1 });
    // Completed on its own day, so the next reminder is still to come.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-01T14:00:00.000Z'));
    try {
      await setTaskStatus('task-1', 'done');
    } finally {
      vi.useRealTimers();
    }

    expect(mocks.bulkPutReminders).toHaveBeenCalledWith([
      expect.objectContaining({
        taskId: 'task-test',
        triggerAt: '2026-08-02T13:00:00.000Z',
        delivered: false,
      }),
    ]);
    expect(mocks.put).toHaveBeenLastCalledWith(
      expect.objectContaining({
        id: 'task-test',
        reminders: [expect.objectContaining({ taskId: 'task-test' })],
      }),
    );
  });
});

describe('setTaskStatus on a recurring task', () => {
  const recurring = {
    id: 'task-1',
    title: 'Daily planning',
    status: 'todo',
    priority: 0,
    scheduledFor: '2026-08-01',
    tags: [],
    reminders: [],
    checklist: [],
    order: 1,
    recurrence: { freq: 'daily', interval: 1 },
    createdAt: '2026-08-01T12:00:00.000Z',
    updatedAt: '2026-08-01T12:00:00.000Z',
    version: 1,
    deviceId: 'device-original',
  } satisfies Task;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue(recurring);
    mocks.last.mockResolvedValue({ order: 1 });
    mocks.sameDay.mockResolvedValue([]);
  });

  it('creates the next occurrence once when the task is completed again', async () => {
    // Ticked off, unticked, and ticked again: the occurrence from the first
    // completion is already there.
    mocks.sameDay.mockResolvedValue([
      { ...recurring, id: 'task-next', scheduledFor: '2026-08-02', version: 1 },
    ]);
    await setTaskStatus('task-1', 'done');

    expect(mocks.put).toHaveBeenCalledTimes(1);
    expect(mocks.put).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'task-1', status: 'done' }),
    );
  });

  it('still creates the next occurrence beside an unrelated task that day', async () => {
    mocks.sameDay.mockResolvedValue([
      { ...recurring, id: 'other', title: 'Weekly review', scheduledFor: '2026-08-02' },
      {
        ...recurring,
        id: 'gone',
        scheduledFor: '2026-08-02',
        deletedAt: '2026-08-01T13:00:00.000Z',
      },
    ]);
    await setTaskStatus('task-1', 'done');

    expect(mocks.put).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'task-test', scheduledFor: '2026-08-02' }),
    );
  });
});

describe('softDeleteTask', () => {
  it('does not create another operation for a deleted task', async () => {
    vi.clearAllMocks();
    mocks.get.mockResolvedValue({ id: 'task-1', deletedAt: '2026-08-01T12:00:00.000Z' });

    await softDeleteTask('task-1');

    expect(mocks.put).not.toHaveBeenCalled();
    expect(mocks.enqueueOp).not.toHaveBeenCalled();
  });
});

describe('projectRecurringReminders', () => {
  it('drops shifted reminders that overflow the JavaScript date range', () => {
    const previous = {
      scheduledFor: '2026-08-01',
      reminders: [
        {
          id: 'reminder-old',
          taskId: 'task-old',
          triggerAt: '+275760-09-12T00:00:00.000Z',
          delivered: false,
        },
      ],
    } as Task;
    const projected = { scheduledFor: '2026-08-03' } as Task;

    expect(projectRecurringReminders(previous, projected, 'task-new')).toEqual([]);
  });

  // A synced scheduledFor can be a full timestamp. Appending T00:00:00 to one
  // made it unparseable, so the next occurrence lost every reminder.
  it('carries reminders forward from a timestamp scheduledFor', () => {
    const previous = {
      scheduledFor: new Date(2026, 7, 1, 10).toISOString(),
      reminders: [
        {
          id: 'reminder-old',
          taskId: 'task-old',
          triggerAt: new Date(2026, 7, 1, 8).toISOString(),
          delivered: false,
        },
      ],
    } as Task;
    const projected = { scheduledFor: '2026-08-03' } as Task;

    expect(
      projectRecurringReminders(previous, projected, 'task-new', new Date(2026, 7, 1, 12)),
    ).toMatchObject([
      { taskId: 'task-new', triggerAt: new Date(2026, 7, 3, 8).toISOString(), delivered: false },
    ]);
  });

  it('keeps a reminder that lands in the past but does not let it fire', () => {
    const previous = {
      scheduledFor: '2026-08-01',
      reminders: [
        {
          id: 'reminder-old',
          taskId: 'task-old',
          triggerAt: new Date(2026, 7, 1, 9).toISOString(),
          delivered: false,
        },
      ],
    } as Task;
    // A daily task completed on the 5th, four days late: the next occurrence
    // is the 2nd, so its 9:00 reminder has already passed.
    const projected = { scheduledFor: '2026-08-02' } as Task;

    expect(
      projectRecurringReminders(previous, projected, 'task-new', new Date(2026, 7, 5, 18)),
    ).toMatchObject([
      { taskId: 'task-new', triggerAt: new Date(2026, 7, 2, 9).toISOString(), delivered: true },
    ]);
  });

  it('preserves reminder wall-clock time when a recurrence crosses daylight saving time', () => {
    const previousTimezone = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    try {
      const previous = {
        scheduledFor: '2026-03-07',
        reminders: [
          {
            id: 'reminder-old',
            taskId: 'task-old',
            // 08:00 local time on the day before the scheduled task in Chicago.
            triggerAt: '2026-03-06T14:00:00.000Z',
            delivered: false,
          },
        ],
      } as Task;
      const projected = { scheduledFor: '2026-03-14' } as Task;

      expect(projectRecurringReminders(previous, projected, 'task-new')).toMatchObject([
        { triggerAt: '2026-03-13T13:00:00.000Z' },
      ]);
    } finally {
      if (previousTimezone === undefined) delete process.env.TZ;
      else process.env.TZ = previousTimezone;
    }
  });
});

describe('rescheduleTask', () => {
  beforeEach(() => {
    mocks.get.mockReset().mockResolvedValue({
      id: 'task-1',
      title: 'Original',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 1,
      scheduledFor: '2026-09-20',
      createdAt: '2026-07-01T12:00:00.000Z',
      updatedAt: '2026-07-02T12:00:00.000Z',
      version: 4,
      deviceId: 'device-original',
    } satisfies Task);
    mocks.put.mockReset();
    mocks.enqueueOp.mockReset();
  });

  it('moves the task to the given day', async () => {
    await rescheduleTask('task-1', '2026-09-26');
    expect(mocks.put.mock.calls[0]?.[0]).toMatchObject({ scheduledFor: '2026-09-26' });
  });

  it('carries a time block to the new day at the same local time', async () => {
    mocks.get.mockResolvedValue({
      ...(await mocks.get()),
      startAt: new Date(2026, 8, 20, 9).toISOString(),
      endAt: new Date(2026, 8, 20, 10).toISOString(),
    });
    await rescheduleTask('task-1', '2026-09-26');
    expect(mocks.put.mock.calls[0]?.[0]).toMatchObject({
      scheduledFor: '2026-09-26',
      startAt: new Date(2026, 8, 26, 9).toISOString(),
      endAt: new Date(2026, 8, 26, 10).toISOString(),
    });
  });

  it('carries a quick add due time that matches the start', async () => {
    const at = new Date(2026, 8, 20, 15).toISOString();
    mocks.get.mockResolvedValue({ ...(await mocks.get()), startAt: at, dueAt: at });
    await rescheduleTask('task-1', '2026-09-26');
    const moved = new Date(2026, 8, 26, 15).toISOString();
    expect(mocks.put.mock.calls[0]?.[0]).toMatchObject({ startAt: moved, dueAt: moved });
  });

  it('clears the day for an absent or empty value rather than storing one', async () => {
    // The unscheduled state is a missing scheduledFor. Passing '' straight
    // through would leave a blank string that no day view matches.
    for (const value of [undefined, '']) {
      mocks.put.mockReset();
      await rescheduleTask('task-1', value);
      expect(mocks.put.mock.calls[0]?.[0].scheduledFor).toBeUndefined();
    }
  });

  it('rejects a non-empty value that is not a calendar day', async () => {
    // Only '' means "unschedule". Anything else is validated, so a whitespace
    // or malformed day is refused instead of silently clearing the schedule.
    for (const value of ['   ', '2026-02-30', 'tomorrow']) {
      await expect(rescheduleTask('task-1', value)).rejects.toThrow(
        'Task schedule must be a valid calendar day.',
      );
    }
    expect(mocks.put).not.toHaveBeenCalled();
  });
});

describe('setChecklist', () => {
  beforeEach(() => {
    mocks.get.mockReset().mockResolvedValue({
      id: 'task-1',
      title: 'Original',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 1,
      createdAt: '2026-07-01T12:00:00.000Z',
      updatedAt: '2026-07-02T12:00:00.000Z',
      version: 4,
      deviceId: 'device-original',
    } satisfies Task);
    mocks.put.mockReset();
    mocks.enqueueOp.mockReset();
  });

  it('stores a trimmed checklist and bumps the version once', async () => {
    await setChecklist('task-1', [{ id: ' item-1 ', text: '  Buy milk  ', done: false }]);
    expect(mocks.put.mock.calls[0]?.[0]).toMatchObject({
      checklist: [{ id: 'item-1', text: 'Buy milk', done: false }],
      version: 5,
    });
    expect(mocks.enqueueOp).toHaveBeenCalledTimes(1);
  });

  it('rejects a malformed checklist instead of writing it', async () => {
    for (const bad of [
      [{ id: 'a', text: '', done: false }],
      [{ id: '', text: 'x', done: false }],
      [{ id: 'a', text: 'x', done: 'yes' }],
      [
        { id: 'dupe', text: 'x', done: false },
        { id: 'dupe', text: 'y', done: false },
      ],
      'not-a-list',
    ]) {
      await expect(setChecklist('task-1', bad as never)).rejects.toThrow(
        'Task checklist must be valid.',
      );
    }
    expect(mocks.put).not.toHaveBeenCalled();
  });
});

describe('task field bounds', () => {
  it('bounds the notes the task drawer writes', async () => {
    await expect(addTask('Call supplier', { notes: 'n'.repeat(4000) })).resolves.toMatchObject({
      notes: 'n'.repeat(4000),
    });
    await expect(addTask('Call supplier', { notes: 'n'.repeat(4001) })).rejects.toThrow(
      'Task notes must contain at most 4000 characters.',
    );
  });

  it('counts the notes bound in characters, not UTF-16 units', async () => {
    await expect(
      addTask('Call supplier', { notes: '\u{1F600}'.repeat(4000) }),
    ).resolves.toMatchObject({ title: 'Call supplier' });
  });

  it('bounds a checklist entry the way projects and content already do', async () => {
    await expect(
      addTask('Call supplier', {
        checklist: [{ id: 'item-1', text: 't'.repeat(501), done: false }],
      }),
      // The drawer shows this verbatim, so a step typed too long says so.
    ).rejects.toThrow('Task checklist step must contain at most 500 characters.');
    await expect(
      addTask('Call supplier', {
        checklist: [{ id: 'i'.repeat(129), text: 'Confirm price', done: false }],
      }),
    ).rejects.toThrow('Task checklist must be valid.');
  });

  it('bounds a foreign key so a synced reference cannot be arbitrary', async () => {
    await expect(addTask('Call supplier', { projectId: 'p'.repeat(129) })).rejects.toThrow(
      'Task references must be valid.',
    );
  });
});
