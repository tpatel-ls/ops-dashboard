import { describe, expect, it } from 'vitest';
import type { RecurrenceRule, Task } from './types';
import { nextOccurrence, projectNextTask, shouldGenerateNext } from './recurrence';

describe('nextOccurrence', () => {
  it('uses the configured weekly interval without byDay', () => {
    expect(
      nextOccurrence({ freq: 'weekly', interval: 3 }, new Date('2026-04-26'))
        .toISOString()
        .slice(0, 10),
    ).toBe('2026-05-17');
  });
  it('floors a fractional monthly interval', () => {
    expect(
      nextOccurrence({ freq: 'monthly', interval: 1.9 }, new Date('2026-04-26'))
        .toISOString()
        .slice(0, 10),
    ).toBe('2026-05-26');
  });
  it('clamps a zero interval to one day', () => {
    expect(
      nextOccurrence({ freq: 'daily', interval: 0 }, new Date('2026-04-26'))
        .toISOString()
        .slice(0, 10),
    ).toBe('2026-04-27');
  });
  it('handles daily', () => {
    const next = nextOccurrence({ freq: 'daily', interval: 2 }, new Date('2026-04-26'));
    expect(next.toISOString().slice(0, 10)).toBe('2026-04-28');
  });

  it('handles weekly default', () => {
    const next = nextOccurrence({ freq: 'weekly', interval: 1 }, new Date('2026-04-26'));
    expect(next.toISOString().slice(0, 10)).toBe('2026-05-03');
  });

  it('handles weekly with byDay', () => {
    const sun = new Date('2026-04-26');
    const next = nextOccurrence({ freq: 'weekly', interval: 1, byDay: ['MO', 'WE', 'FR'] }, sun);
    expect(next.getDay()).toBe(1);
  });

  it('honors the interval when rolling weekly byDay rules into their next cycle', () => {
    const friday = new Date('2026-04-24T12:00:00');
    const next = nextOccurrence({ freq: 'weekly', interval: 2, byDay: ['MO', 'WE', 'FR'] }, friday);
    expect(next.getDay()).toBe(1);
    expect(next.getDate()).toBe(4);
    expect(next.getMonth()).toBe(4);
  });
  it('skips the current week for multi-week byDay rules', () => {
    const monday = new Date('2026-04-20T12:00:00');
    const next = nextOccurrence({ freq: 'weekly', interval: 2, byDay: ['MO', 'WE', 'FR'] }, monday);

    expect(next.getFullYear()).toBe(2026);
    expect(next.getMonth()).toBe(4);
    expect(next.getDate()).toBe(4);
  });

  it('handles monthly', () => {
    const next = nextOccurrence({ freq: 'monthly', interval: 1 }, new Date('2026-04-26'));
    expect(next.toISOString().slice(0, 10)).toBe('2026-05-26');
  });

  it('normalizes malformed intervals instead of producing an invalid date', () => {
    const anchor = new Date('2026-04-26');
    expect(nextOccurrence({ freq: 'daily', interval: Number.NaN }, anchor)).toEqual(
      new Date('2026-04-27'),
    );
    expect(nextOccurrence({ freq: 'daily', interval: 2.9 }, anchor)).toEqual(
      new Date('2026-04-28'),
    );
  });

  it('ignores malformed weekly day values from synced data', () => {
    const anchor = new Date('2026-04-26');
    const rule = {
      freq: 'weekly',
      interval: 1,
      byDay: ['invalid', 'WE'],
    } as unknown as RecurrenceRule;

    expect(nextOccurrence(rule, anchor).getDay()).toBe(3);
  });

  it('falls back when synced weekly days are not an array', () => {
    const anchor = new Date('2026-04-26');
    const rule = { freq: 'weekly', interval: 2, byDay: 'WE' } as unknown as RecurrenceRule;

    expect(nextOccurrence(rule, anchor).toISOString().slice(0, 10)).toBe('2026-05-10');
  });

  it('rejects unsupported frequencies from malformed synced data', () => {
    const rule = { freq: 'hourly', interval: 1 } as unknown as RecurrenceRule;

    expect(nextOccurrence(rule, new Date('2026-04-26')).getTime()).toBeNaN();
  });
});

describe('projectNextTask', () => {
  it('preserves local wall-clock time across daylight-saving changes', () => {
    const task = {
      id: 'task-1',
      title: 'Weekly planning',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-03-01',
      startAt: new Date(2026, 2, 1, 9).toISOString(),
      endAt: new Date(2026, 2, 1, 10).toISOString(),
      tags: [],
      order: 1,
      recurrence: { freq: 'weekly', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-03-01T14:00:00.000Z',
      updatedAt: '2026-03-01T16:00:00.000Z',
      completedAt: '2026-03-01T16:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    const projected = projectNextTask(task, new Date('2026-03-01T16:00:00.000Z'));

    expect(projected?.scheduledFor).toBe('2026-03-08');
    expect(new Date(projected?.startAt ?? '').getHours()).toBe(9);
    expect(new Date(projected?.endAt ?? '').getHours()).toBe(10);
  });

  // Synced rows reach Dexie through fromRow, which casts without validating,
  // so scheduledFor can arrive as a full timestamp. Only a date-only value was
  // accepted as the anchor, and with no start or due time to fall back on the
  // series ended silently when the task was completed.
  it('anchors on a timestamp scheduledFor by its local day', () => {
    const task = {
      id: 'task-1',
      title: 'Water plants',
      status: 'done',
      priority: 0,
      scheduledFor: new Date(2026, 2, 1, 10).toISOString(),
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 2 },
      reminders: [],
      checklist: [],
      createdAt: '2026-03-01T14:00:00.000Z',
      updatedAt: '2026-03-01T16:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    expect(projectNextTask(task, new Date(2026, 2, 1, 18))?.scheduledFor).toBe('2026-03-03');
  });

  it('advances due timestamps with the recurring task', () => {
    const dueAt = new Date(2026, 6, 31, 17, 30);
    const task = {
      id: 'task-1',
      title: 'Daily report',
      status: 'done',
      priority: 0,
      dueAt: dueAt.toISOString(),
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-07-31T12:00:00.000Z',
      updatedAt: '2026-07-31T22:30:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    const projected = projectNextTask(task, new Date('2026-07-31T22:30:00.000Z'));
    const projectedDue = new Date(projected?.dueAt ?? '');

    expect(projected?.scheduledFor).toBe('2026-08-01');
    expect(projectedDue.getDate()).toBe(1);
    expect(projectedDue.getHours()).toBe(17);
    expect(projectedDue.getMinutes()).toBe(30);
  });

  it('preserves a due date offset from the recurring schedule', () => {
    const task = {
      id: 'task-1',
      title: 'Prepare weekly report',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-03',
      dueAt: new Date(2026, 7, 5, 17).toISOString(),
      tags: [],
      order: 1,
      recurrence: { freq: 'weekly', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-03T12:00:00.000Z',
      updatedAt: '2026-08-05T22:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    const projected = projectNextTask(task, new Date('2026-08-05T22:00:00.000Z'));
    const projectedDue = new Date(projected?.dueAt ?? '');

    expect(projected?.scheduledFor).toBe('2026-08-10');
    expect(projectedDue.getDate()).toBe(12);
    expect(projectedDue.getHours()).toBe(17);
  });

  it('stops a recurrence chain after its configured count', () => {
    const task = {
      id: 'task-1',
      title: 'Three day reset',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1, count: 3 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    const second = projectNextTask(task, new Date('2026-08-01T13:00:00.000Z'));
    const third = projectNextTask(second!, new Date('2026-08-02T13:00:00.000Z'));

    expect(second?.recurrence?.count).toBe(2);
    expect(third?.scheduledFor).toBe('2026-08-03');
    expect(third?.recurrence?.count).toBe(1);
    expect(projectNextTask(third!, new Date('2026-08-03T13:00:00.000Z'))).toBeNull();
  });

  it('resets occurrence-specific progress on the next task', () => {
    const task = {
      id: 'task-1',
      title: 'Daily close',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      tags: [],
      order: 1,
      actualMinutes: 45,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [
        { id: 'item-1', text: 'Reconcile accounts', done: true },
        { id: 'item-2', text: 'Send report', done: false },
      ],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T13:00:00.000Z',
      completedAt: '2026-08-01T13:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    const projected = projectNextTask(task, new Date('2026-08-01T13:00:00.000Z'));

    expect(projected?.actualMinutes).toBeUndefined();
    expect(projected?.checklist).toEqual([
      { id: 'item-1', text: 'Reconcile accounts', done: false },
      { id: 'item-2', text: 'Send report', done: false },
    ]);
    expect(task.checklist[0]?.done).toBe(true);
  });

  it('rejects malformed recurrence anchors without throwing', () => {
    const task = {
      id: 'task-1',
      title: 'Broken schedule',
      status: 'done',
      priority: 0,
      scheduledFor: 'not-a-date',
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    expect(projectNextTask(task)).toBeNull();
  });

  it('uses a valid timed anchor when a synced schedule is malformed', () => {
    const task = {
      id: 'task-1',
      title: 'Timed fallback',
      status: 'done',
      priority: 0,
      scheduledFor: 'not-a-date',
      startAt: '2026-08-01T09:00:00.000Z',
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    expect(projectNextTask(task, new Date('2026-08-01T12:00:00.000Z'))).toMatchObject({
      scheduledFor: '2026-08-02',
      startAt: '2026-08-02T09:00:00.000Z',
    });
  });

  it('stops malformed occurrence counts instead of creating an endless chain', () => {
    const task = {
      id: 'task-1',
      title: 'Broken count',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1, count: Number.NaN },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    expect(projectNextTask(task)).toBeNull();
  });

  it('does not duplicate a task with an unsupported recurrence frequency', () => {
    const task = {
      id: 'task-1',
      title: 'Broken frequency',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      tags: [],
      order: 1,
      recurrence: { freq: 'hourly', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } as unknown as Task;

    expect(projectNextTask(task)).toBeNull();
  });

  it('drops malformed synced checklist collections while projecting', () => {
    const task = {
      id: 'task-1',
      title: 'Broken checklist',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [null, { id: 'valid', text: 'Keep this', done: true }, { id: 'bad' }],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } as unknown as Task;

    expect(projectNextTask(task)?.checklist).toEqual([
      { id: 'valid', text: 'Keep this', done: false },
    ]);
  });

  it('ignores non-string synced time fields during projection', () => {
    const task = {
      id: 'task-1',
      title: 'Broken times',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      startAt: 123,
      endAt: { invalid: true },
      dueAt: 456,
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } as unknown as Task;

    expect(() => projectNextTask(task)).not.toThrow();
    expect(projectNextTask(task)).toMatchObject({ scheduledFor: '2026-08-02' });
  });

  it('drops a recurring end time that overflows the supported date range', () => {
    const task = {
      id: 'task-1',
      title: 'Extreme duration',
      status: 'done',
      priority: 0,
      scheduledFor: '2026-08-01',
      startAt: '-271821-04-21T00:00:00.000Z',
      endAt: '+275760-09-12T00:00:00.000Z',
      tags: [],
      order: 1,
      recurrence: { freq: 'daily', interval: 1 },
      reminders: [],
      checklist: [],
      createdAt: '2026-08-01T12:00:00.000Z',
      updatedAt: '2026-08-01T12:00:00.000Z',
      version: 1,
      deviceId: 'test',
    } satisfies Task;

    expect(projectNextTask(task)).toMatchObject({ scheduledFor: '2026-08-02' });
    expect(projectNextTask(task)?.endAt).toBeUndefined();
  });
});

describe('shouldGenerateNext', () => {
  it('includes timed occurrences on the recurrence end date', () => {
    const rule = { freq: 'daily', interval: 1, endsOn: '2026-04-27' } as const;

    expect(shouldGenerateNext(rule, 1, new Date(2026, 3, 27, 17, 30))).toBe(true);
    expect(shouldGenerateNext(rule, 1, new Date(2026, 3, 28, 9))).toBe(false);
  });

  it('reads a synced timestamp end date as its local day', () => {
    const rule = {
      freq: 'daily',
      interval: 1,
      endsOn: new Date(2026, 3, 27, 20, 0).toISOString(),
    } as const;

    expect(shouldGenerateNext(rule, 1, new Date(2026, 3, 20, 9))).toBe(true);
    expect(shouldGenerateNext(rule, 1, new Date(2026, 3, 27, 17, 30))).toBe(true);
    expect(shouldGenerateNext(rule, 1, new Date(2026, 3, 28, 9))).toBe(false);
  });

  it('stops recurrences with malformed end dates', () => {
    const rule = { freq: 'daily', interval: 1, endsOn: '2026-02-30' } as const;

    expect(shouldGenerateNext(rule, 1, new Date(2026, 1, 28, 9))).toBe(false);
  });

  it('rejects invalid occurrence dates and counters', () => {
    const rule = { freq: 'daily', interval: 1, count: 3 } as const;

    expect(shouldGenerateNext(rule, 1, new Date('invalid'))).toBe(false);
    expect(shouldGenerateNext(rule, Number.NaN, new Date(2026, 1, 28, 9))).toBe(false);
    expect(shouldGenerateNext(rule, -1, new Date(2026, 1, 28, 9))).toBe(false);
    expect(shouldGenerateNext(rule, 0.4, new Date(2026, 1, 28, 9))).toBe(false);
  });
});

describe('monthly and yearly series near the end of the month', () => {
  function task(scheduledFor: string, recurrence: RecurrenceRule): Task {
    return {
      id: 'task-1',
      title: 'Pay rent',
      status: 'done',
      priority: 0,
      order: 1,
      tags: [],
      scheduledFor,
      recurrence,
      reminders: [],
      checklist: [],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      version: 1,
      deviceId: 'device-1',
    };
  }

  /** Completes each occurrence in turn and lists the days the series lands on. */
  function chain(start: string, rule: RecurrenceRule, steps: number): string[] {
    const days: string[] = [];
    let current = task(start, rule);
    for (let i = 0; i < steps; i += 1) {
      const next = projectNextTask(current, new Date('2026-01-01T12:00:00'));
      if (!next?.scheduledFor) break;
      days.push(next.scheduledFor);
      current = next;
    }
    return days;
  }

  it('returns a series on the 31st to the 31st after a shorter month', () => {
    expect(chain('2027-01-31', { freq: 'monthly', interval: 1 }, 4)).toEqual([
      '2027-02-28',
      '2027-03-31',
      '2027-04-30',
      '2027-05-31',
    ]);
  });

  it('returns a leap-day yearly series to Feb 29 in the next leap year', () => {
    expect(chain('2028-02-29', { freq: 'yearly', interval: 1 }, 4)).toEqual([
      '2029-02-28',
      '2030-02-28',
      '2031-02-28',
      '2032-02-29',
    ]);
  });

  it('follows a clamped occurrence the user moved to another day', () => {
    const moved = task('2027-02-15', { freq: 'monthly', interval: 1, monthDay: 31 });
    const next = projectNextTask(moved, new Date('2026-01-01T12:00:00'));
    expect(next?.scheduledFor).toBe('2027-03-15');
    expect(next?.recurrence).toEqual({ freq: 'monthly', interval: 1 });
  });

  it('records no series day when no month clamps the occurrence', () => {
    const next = projectNextTask(
      task('2027-01-15', { freq: 'monthly', interval: 1 }),
      new Date('2026-01-01T12:00:00'),
    );
    expect(next?.recurrence).toEqual({ freq: 'monthly', interval: 1 });
  });
});
