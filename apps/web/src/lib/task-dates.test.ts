import { afterEach, describe, expect, it } from 'vitest';
import type { Task } from '@ops-dashboard/core';
import {
  dailyMissionTasks,
  summarizeTodayTasks,
  summarizeOpenTasks,
  compareTasksByCommitment,
  taskCommitmentDay,
  taskDueOrScheduledDay,
  taskIsOverdue,
  timeBlockOnDay,
  taskScheduledOn,
  taskNeedsAttentionBy,
  taskOnScheduleGrid,
  tasksByScheduledDay,
} from './task-dates';

describe('task calendar dates', () => {
  it('prefers a due day over a later scheduled day for labels', () => {
    expect(
      taskDueOrScheduledDay({ dueAt: '2026-08-24T12:00:00Z', scheduledFor: '2026-08-25' }),
    ).toBe('2026-08-24');
  });
  it('uses the browser-local day for timestamped deadlines', () => {
    const originalTimezone = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    try {
      const task = { dueAt: '2026-08-25T01:00:00.000Z' };

      expect(taskCommitmentDay(task)).toBe('2026-08-24');
      expect(taskNeedsAttentionBy(task, '2026-08-24')).toBe(true);
      expect(taskIsOverdue(task, '2026-08-25')).toBe(true);
    } finally {
      process.env.TZ = originalTimezone;
    }
  });

  it('uses the earlier of a schedule and deadline', () => {
    expect(
      taskCommitmentDay({ scheduledFor: '2026-08-27', dueAt: '2026-08-26T12:00:00.000Z' }),
    ).toBe('2026-08-26');
  });

  it('ignores malformed task and comparison dates', () => {
    const task = { scheduledFor: '2026-02-30', dueAt: 'not-a-date' };

    expect(taskCommitmentDay(task)).toBeUndefined();
    expect(taskNeedsAttentionBy(task, '2026-08-24')).toBe(false);
    expect(taskNeedsAttentionBy({}, '2026-99-99')).toBe(false);
    expect(taskIsOverdue(task, '2026-08-24')).toBe(false);
  });
  it('treats a task due today as needing attention today', () => {
    expect(taskNeedsAttentionBy({ dueAt: '2026-08-24T12:00:00Z' }, '2026-08-24')).toBe(true);
  });
  it('does not mark a task due today as overdue', () => {
    expect(taskIsOverdue({ dueAt: '2026-08-24' }, '2026-08-24')).toBe(false);
  });
  it('uses a due date when no schedule exists', () => {
    expect(taskCommitmentDay({ dueAt: '2026-08-24' })).toBe('2026-08-24');
  });
  it('uses a schedule when no due date exists', () => {
    expect(taskCommitmentDay({ scheduledFor: '2026-08-24' })).toBe('2026-08-24');
  });
  it('rejects malformed calendar days for overdue checks', () => {
    expect(taskIsOverdue({ dueAt: '2026-08-23' }, 'yesterday')).toBe(false);
  });
  it('counts completed tasks finished today in today summaries', () => {
    const completed = {
      id: 'done',
      title: 'Done',
      status: 'done',
      completedAt: '2026-08-24T12:00:00Z',
    } as Task;
    expect(summarizeTodayTasks([completed], '2026-08-24')).toMatchObject({ total: 1, done: 1 });
  });
  it('excludes archived tasks from today summaries', () => {
    const archived = { id: 'archived', title: 'Archived', status: 'archived' } as Task;
    expect(summarizeTodayTasks([archived], '2026-08-24')).toEqual({
      total: 0,
      done: 0,
      overdue: 0,
    });
  });
  it('orders equal commitments by id as a stable tie breaker', () => {
    const make = (id: string) =>
      ({ id, title: id, status: 'todo', priority: 0, scheduledFor: '2026-08-24' }) as Task;
    expect([make('b'), make('a')].sort(compareTasksByCommitment).map((task) => task.id)).toEqual([
      'a',
      'b',
    ]);
  });
  it('keeps malformed imported priorities from poisoning the order', () => {
    const make = (id: string, priority: number) =>
      ({ id, title: id, status: 'todo', priority, scheduledFor: '2026-08-24' }) as Task;

    expect(
      [make('malformed', Number.NaN), make('urgent', 3)]
        .sort(compareTasksByCommitment)
        .map((task) => task.id),
    ).toEqual(['urgent', 'malformed']);
  });
  it('reports high priority open tasks independently of date', () => {
    const high = { id: 'high', title: 'High', status: 'todo', priority: 3 } as Task;
    expect(summarizeOpenTasks([high], '2026-08-24').high).toBe(1);
  });
});

describe('open task dates', () => {
  const task = (id: string, patch: Partial<Task>): Task =>
    ({
      id,
      title: id,
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 0,
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
      ...patch,
    }) as Task;

  it('sorts by the earliest valid commitment then priority', () => {
    const items = [
      task('undated', {}),
      task('later', { scheduledFor: '2026-08-26' }),
      task('urgent', { dueAt: '2026-08-25T12:00:00Z', priority: 3 }),
      task('normal', { scheduledFor: '2026-08-25' }),
    ];

    expect(items.sort(compareTasksByCommitment).map((item) => item.id)).toEqual([
      'urgent',
      'normal',
      'later',
      'undated',
    ]);
  });

  it('summarizes open work using normalized dates', () => {
    const items = [
      task('overdue', { dueAt: '2026-08-23T12:00:00Z' }),
      task('today', { scheduledFor: '2026-08-24', priority: 2 }),
      task('invalid', { dueAt: 'not-a-date', priority: 3 }),
      task('fractional', { priority: 2.5 as Task['priority'] }),
    ];

    expect(summarizeOpenTasks(items, '2026-08-24')).toEqual({
      overdue: 1,
      today: 1,
      high: 2,
    });
  });

  it('excludes completed, archived, and deleted tasks from open summaries', () => {
    const items = [
      task('open', { scheduledFor: '2026-08-24', priority: 2 }),
      task('done', { scheduledFor: '2026-08-24', status: 'done', priority: 3 }),
      task('archived', { dueAt: '2026-08-23T12:00:00Z', status: 'archived', priority: 3 }),
      task('deleted', {
        dueAt: '2026-08-23T12:00:00Z',
        deletedAt: '2026-08-24T12:00:00Z',
        priority: 3,
      }),
    ];

    expect(summarizeOpenTasks(items, '2026-08-24')).toEqual({
      overdue: 0,
      today: 1,
      high: 1,
    });
  });
});

describe('summarizeTodayTasks', () => {
  const task = (patch: Partial<Task>): Task =>
    ({
      id: 'task',
      title: 'Task',
      status: 'todo',
      priority: 0,
      tags: [],
      reminders: [],
      checklist: [],
      order: 0,
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
      ...patch,
    }) as Task;

  it('counts due, completed, and overdue live tasks', () => {
    const result = summarizeTodayTasks(
      [
        task({ dueAt: '2026-08-24T12:00:00Z' }),
        task({ scheduledFor: '2026-08-24', status: 'done' }),
        task({ startAt: '2026-08-24T15:00:00Z' }),
        task({ scheduledFor: '2026-08-23' }),
        task({ dueAt: 'invalid' }),
        task({ scheduledFor: '2026-08-24', deletedAt: '2026-08-24T12:00:00Z' }),
      ],
      '2026-08-24',
    );

    expect(result).toEqual({ total: 3, done: 1, overdue: 1 });
  });

  it('does not carry completed overdue work into later daily totals', () => {
    const result = summarizeTodayTasks(
      [
        task({
          dueAt: '2026-08-20T12:00:00Z',
          status: 'done',
          completedAt: '2026-08-21T12:00:00Z',
        }),
        task({
          dueAt: '2026-08-20T12:00:00Z',
          status: 'done',
          completedAt: '2026-08-24T12:00:00Z',
        }),
      ],
      '2026-08-24',
    );

    expect(result).toEqual({ total: 1, done: 1, overdue: 0 });
  });
});

describe('taskDueOrScheduledDay', () => {
  const originalTimeZone = process.env.TZ;
  afterEach(() => {
    process.env.TZ = originalTimeZone;
  });

  function inTimeZone<T>(timeZone: string, run: () => T): T {
    process.env.TZ = timeZone;
    return run();
  }

  it('prefers the due day over the scheduled day', () => {
    expect(
      taskDueOrScheduledDay({ dueAt: '2026-09-19T12:00:00.000Z', scheduledFor: '2026-09-25' }),
    ).toBe('2026-09-19');
  });

  it('falls back to the scheduled day', () => {
    expect(taskDueOrScheduledDay({ scheduledFor: '2026-09-25' })).toBe('2026-09-25');
    expect(taskDueOrScheduledDay({})).toBeUndefined();
  });

  it('reports the local day west of UTC, not the UTC day', () => {
    // 20:00 on Sep 19 in Chicago is already Sep 20 in UTC. Slicing the stored
    // instant labelled this task "Tomorrow" and let it skip the overdue check.
    const dueAt = '2026-09-20T01:00:00.000Z';
    expect(dueAt.slice(0, 10)).toBe('2026-09-20');
    expect(inTimeZone('America/Chicago', () => taskDueOrScheduledDay({ dueAt }))).toBe(
      '2026-09-19',
    );
  });

  it('reports the local day east of UTC, not the UTC day', () => {
    // 08:00 on Sep 20 in Tokyo is still Sep 19 in UTC.
    const dueAt = '2026-09-19T23:00:00.000Z';
    expect(dueAt.slice(0, 10)).toBe('2026-09-19');
    expect(inTimeZone('Asia/Tokyo', () => taskDueOrScheduledDay({ dueAt }))).toBe('2026-09-20');
  });

  it('has no day for values that do not parse', () => {
    expect(taskDueOrScheduledDay({ dueAt: 'not-a-date' })).toBeUndefined();
    expect(taskDueOrScheduledDay({ scheduledFor: '2026-02-30' })).toBeUndefined();
  });
});

describe('taskScheduledOn', () => {
  it('matches a task scheduled on that day', () => {
    expect(taskScheduledOn({ scheduledFor: '2026-09-19' }, '2026-09-19')).toBe(true);
    expect(taskScheduledOn({ scheduledFor: '2026-09-20' }, '2026-09-19')).toBe(false);
    expect(taskScheduledOn({}, '2026-09-19')).toBe(false);
  });

  it('places a task whose scheduledFor is a full timestamp', () => {
    // A raw `=== day` comparison never matched these, so the task did not show
    // up on any day of the month grid or week board at all.
    const scheduledFor = new Date(2026, 8, 19, 9, 0).toISOString();
    expect(scheduledFor === '2026-09-19').toBe(false);
    expect(taskScheduledOn({ scheduledFor }, '2026-09-19')).toBe(true);
  });

  it('ignores a scheduledFor that is not a real calendar day', () => {
    expect(taskScheduledOn({ scheduledFor: '2026-02-30' }, '2026-02-30')).toBe(false);
    expect(taskScheduledOn({ scheduledFor: 'not-a-day' }, '2026-09-19')).toBe(false);
  });

  it('never matches when the requested day is not a real calendar day', () => {
    expect(taskScheduledOn({ scheduledFor: '2026-09-19' }, '2026-02-30')).toBe(false);
    expect(taskScheduledOn({ scheduledFor: '2026-09-19' }, 'today')).toBe(false);
  });
});

describe('tasksByScheduledDay', () => {
  it('groups tasks exactly as taskScheduledOn matches them, in input order', () => {
    const tasks = [
      { id: 'a', scheduledFor: '2026-09-19' },
      { id: 'b', scheduledFor: new Date(2026, 8, 19, 9, 0).toISOString() },
      { id: 'c', scheduledFor: '2026-09-20' },
      { id: 'd', scheduledFor: '2026-02-30' },
      { id: 'e', scheduledFor: 'not-a-day' },
      { id: 'f' },
    ];
    const byDay = tasksByScheduledDay(tasks);

    expect([...byDay.keys()].sort()).toEqual(['2026-09-19', '2026-09-20']);
    for (const day of ['2026-09-19', '2026-09-20', '2026-02-30']) {
      expect((byDay.get(day) ?? []).map((t) => t.id)).toEqual(
        tasks.filter((t) => taskScheduledOn(t, day)).map((t) => t.id),
      );
    }
    expect(byDay.get('2026-09-19')!.map((t) => t.id)).toEqual(['a', 'b']);
  });
});

describe('taskOnScheduleGrid', () => {
  it('keeps scheduled tasks, including finished ones', () => {
    expect(taskOnScheduleGrid({ status: 'todo', scheduledFor: '2026-10-31' })).toBe(true);
    expect(taskOnScheduleGrid({ status: 'done', scheduledFor: '2026-10-31' })).toBe(true);
  });

  it('leaves out archived, deleted, and unscheduled tasks', () => {
    expect(taskOnScheduleGrid({ status: 'archived', scheduledFor: '2026-10-31' })).toBe(false);
    expect(
      taskOnScheduleGrid({
        status: 'todo',
        scheduledFor: '2026-10-31',
        deletedAt: '2026-10-30T12:00:00.000Z',
      }),
    ).toBe(false);
    expect(taskOnScheduleGrid({ status: 'todo' })).toBe(false);
  });
});

describe('dailyMissionTasks', () => {
  const task = (id: string, patch: Partial<Task> = {}): Task =>
    ({ id, title: id, status: 'todo', priority: 0, starred: true, ...patch }) as Task;

  it('keeps only starred open tasks', () => {
    const tasks = [
      task('kept'),
      task('unstarred', { starred: false }),
      task('done', { status: 'done' }),
      task('archived', { status: 'archived' }),
      task('deleted', { deletedAt: '2026-08-24T00:00:00Z' }),
    ];
    expect(dailyMissionTasks(tasks).map((t) => t.id)).toEqual(['kept']);
  });

  it('shows the three most pressing starred tasks regardless of storage order', () => {
    const tasks = [
      task('a-someday'),
      task('b-later', { scheduledFor: '2026-08-30' }),
      task('c-urgent-today', { scheduledFor: '2026-08-24', priority: 3 }),
      task('d-today', { scheduledFor: '2026-08-24' }),
    ];
    const expected = ['c-urgent-today', 'd-today', 'b-later'];
    expect(dailyMissionTasks(tasks).map((t) => t.id)).toEqual(expected);
    expect(dailyMissionTasks([...tasks].reverse()).map((t) => t.id)).toEqual(expected);
  });
});

describe('timeBlockOnDay', () => {
  const at = (day: number, hours: number, minutes = 0) =>
    new Date(2026, 8, day, hours, minutes).toISOString();

  it('moves the block to the new day at the same local time and length', () => {
    expect(timeBlockOnDay({ startAt: at(20, 9), endAt: at(20, 10, 30) }, '2026-09-26')).toEqual({
      startAt: at(26, 9),
      endAt: at(26, 10, 30),
    });
  });

  it('keeps a block that runs past midnight the same length', () => {
    expect(timeBlockOnDay({ startAt: at(20, 23), endAt: at(21, 1) }, '2026-09-26')).toEqual({
      startAt: at(26, 23),
      endAt: at(27, 1),
    });
  });

  it('moves only the start when there is no usable end', () => {
    expect(timeBlockOnDay({ startAt: at(20, 9) }, '2026-09-26')).toEqual({ startAt: at(26, 9) });
    expect(timeBlockOnDay({ startAt: at(20, 9), endAt: 'bad' }, '2026-09-26')).toEqual({
      startAt: at(26, 9),
    });
  });

  it('moves a due time that matches the start, as quick add sets it', () => {
    expect(timeBlockOnDay({ startAt: at(20, 15), dueAt: at(20, 15) }, '2026-09-26')).toEqual({
      startAt: at(26, 15),
      dueAt: at(26, 15),
    });
  });

  it('leaves a separate deadline where it is', () => {
    expect(timeBlockOnDay({ startAt: at(20, 9), dueAt: at(28, 17) }, '2026-09-26')).toEqual({
      startAt: at(26, 9),
    });
    expect(timeBlockOnDay({ startAt: at(20, 9), dueAt: '2026-09-20' }, '2026-09-26')).toEqual({
      startAt: at(26, 9),
    });
  });

  it('leaves the task alone without a block or a calendar day to move it to', () => {
    expect(timeBlockOnDay({}, '2026-09-26')).toEqual({});
    expect(timeBlockOnDay({ startAt: 'bad' }, '2026-09-26')).toEqual({});
    for (const day of [undefined, '', '2026-02-30', 'tomorrow']) {
      expect(timeBlockOnDay({ startAt: at(20, 9) }, day)).toEqual({});
    }
  });
});
