import { describe, expect, it } from 'vitest';
import {
  taskClockTime,
  taskDateLabel,
  taskFocusedLabel,
  taskPlanningTimestamp,
  taskReminderLabel,
  taskResultSummary,
  taskSearchStatus,
  taskStartTimePatch,
  taskClockDay,
  taskEndClockDay,
  taskRepeatDetail,
} from './task-presentation';

describe('taskPlanningTimestamp', () => {
  it('uses the first valid planning instant', () => {
    expect(
      taskPlanningTimestamp({
        startAt: 'not-a-date',
        dueAt: '2026-08-26T14:00:00.000Z',
        scheduledFor: '2026-08-27',
      }),
    ).toBe(Date.parse('2026-08-26T14:00:00.000Z'));
  });

  it('ignores tasks without valid planning dates', () => {
    expect(
      taskPlanningTimestamp({ startAt: 'invalid', scheduledFor: '2026-02-30' }),
    ).toBeUndefined();
  });
});

describe('taskResultSummary', () => {
  it.each([
    [0, false, 'No tasks'],
    [1, false, '1 task'],
    [4, false, '4 tasks'],
    [0, true, 'No matching tasks'],
    [1, true, '1 matching task'],
    [4, true, '4 matching tasks'],
  ] as const)('summarizes %i tasks with filtered=%s', (count, filtered, expected) => {
    expect(taskResultSummary(count, filtered)).toBe(expected);
  });
});

describe('taskDateLabel', () => {
  const today = '2026-07-26';

  it.each([
    ['2026-07-26', false, 'Today'],
    ['2026-07-27', false, 'Tomorrow'],
    ['2026-07-25', false, 'Yesterday'],
    ['2026-07-24', false, 'Overdue · Jul 24'],
    ['2026-07-30', false, 'Jul 30'],
    ['2026-07-24', true, 'Jul 24'],
    ['2025-07-24', false, 'Overdue · Jul 24, 2025'],
    ['2027-01-04', false, 'Jan 4, 2027'],
  ] as const)('presents %s for done=%s', (date, done, expected) => {
    expect(taskDateLabel(date, today, done)).toBe(expected);
  });

  it('does not derive labels from malformed calendar inputs', () => {
    expect(taskDateLabel('2026-07-24 trailing', today, false)).toBe('2026-07-24 trailing');
    expect(taskDateLabel('2026-02-30', today, false)).toBe('2026-02-30');
    expect(taskDateLabel('2026-07-24', 'not-a-day', false)).toBe('Jul 24, 2026');
  });
});

describe('taskClockTime', () => {
  it('formats a parseable instant as a time input value', () => {
    const at = new Date(2026, 8, 19, 14, 5).toISOString();
    expect(taskClockTime(at)).toBe('14:05');
  });

  it('returns an empty value instead of throwing on an unreadable instant', () => {
    expect(taskClockTime(undefined)).toBe('');
    expect(taskClockTime('')).toBe('');
    expect(taskClockTime('not-a-date')).toBe('');
    expect(taskClockTime('2026-02-30')).toBe('');
  });
});

describe('taskReminderLabel', () => {
  it('formats a parseable trigger instant', () => {
    const at = new Date(2026, 8, 19, 9, 30).toISOString();
    expect(taskReminderLabel(at)).toBe('Sat 19 Sep 09:30');
  });

  it('states that the time is unavailable rather than throwing', () => {
    expect(taskReminderLabel('not-a-date')).toBe('Time unavailable');
    expect(taskReminderLabel(undefined)).toBe('Time unavailable');
  });
});

describe('taskSearchStatus', () => {
  it('labels archived tasks as archived rather than open', () => {
    expect(taskSearchStatus('archived')).toEqual({ label: 'Archived', closed: true });
  });

  it('treats done as closed and every other status as open', () => {
    expect(taskSearchStatus('done')).toEqual({ label: 'Done', closed: true });
    for (const status of ['backlog', 'todo', 'doing', 'blocked'] as const) {
      expect(taskSearchStatus(status)).toEqual({ label: 'Open', closed: false });
    }
  });

  it('keeps an archived task with a past date from reading as overdue', () => {
    const { closed } = taskSearchStatus('archived');
    expect(taskDateLabel('2026-07-24', '2026-07-26', closed)).toBe('Jul 24');
  });
});

describe('taskClockDay', () => {
  const tomorrowAt3 = new Date(2026, 10, 26, 15).toISOString();

  it('places times on the scheduled day, read as a local day', () => {
    expect(taskClockDay({ scheduledFor: '2026-12-02' }, '2026-11-25')).toBe('2026-12-02');
    expect(
      taskClockDay({ scheduledFor: new Date(2026, 11, 2, 10).toISOString() }, '2026-11-25'),
    ).toBe('2026-12-02');
  });

  it('keeps an unscheduled block on the day it starts, else uses today', () => {
    expect(taskClockDay({ startAt: tomorrowAt3 }, '2026-11-25')).toBe('2026-11-26');
    expect(taskClockDay({}, '2026-11-25')).toBe('2026-11-25');
    expect(taskClockDay({ scheduledFor: 'nope', startAt: 'nope' }, '2026-11-25')).toBe(
      '2026-11-25',
    );
  });

  it('puts an end on the day its start is on', () => {
    expect(
      taskEndClockDay({ scheduledFor: '2026-11-25', startAt: tomorrowAt3 }, '2026-11-24'),
    ).toBe('2026-11-26');
    expect(taskEndClockDay({ scheduledFor: '2026-11-25' }, '2026-11-24')).toBe('2026-11-25');
  });
});

describe('taskStartTimePatch', () => {
  const at = (hours: number, minutes = 0) => new Date(2026, 8, 19, hours, minutes).toISOString();
  const task = { startAt: at(9), endAt: at(10) };

  it('keeps the end when the new start is still before it', () => {
    expect(taskStartTimePatch(task, '2026-09-19', '09:30')).toEqual({ startAt: at(9, 30) });
  });

  it('moves the end with a start set at or past it, keeping the block length', () => {
    expect(taskStartTimePatch(task, '2026-09-19', '14:00')).toEqual({
      startAt: at(14),
      endAt: at(15),
    });
    expect(taskStartTimePatch(task, '2026-09-19', '10:00')).toEqual({
      startAt: at(10),
      endAt: at(11),
    });
  });

  it('leaves an end with no readable previous start for the validator to judge', () => {
    expect(taskStartTimePatch({ endAt: at(10) }, '2026-09-19', '14:00')).toEqual({
      startAt: at(14),
    });
    expect(taskStartTimePatch({ startAt: 'bad', endAt: at(10) }, '2026-09-19', '14:00')).toEqual({
      startAt: at(14),
    });
  });

  it('clears the start for an empty time value', () => {
    expect(taskStartTimePatch(task, '2026-09-19', '')).toEqual({ startAt: undefined });
  });

  it('moves or clears a due time that matches the start, as quick add sets it', () => {
    const typed = { startAt: at(15), dueAt: at(15) };
    expect(taskStartTimePatch(typed, '2026-09-19', '17:00')).toEqual({
      startAt: at(17),
      dueAt: at(17),
    });
    expect(taskStartTimePatch(typed, '2026-09-19', '')).toEqual({
      startAt: undefined,
      dueAt: undefined,
    });
  });

  it('leaves a separate deadline alone', () => {
    const deadline = { startAt: at(9), dueAt: at(17) };
    expect(taskStartTimePatch(deadline, '2026-09-19', '11:00')).toEqual({ startAt: at(11) });
    expect(taskStartTimePatch(deadline, '2026-09-19', '')).toEqual({ startAt: undefined });
  });
});

describe('taskFocusedLabel', () => {
  it('states recorded focus time in hours and minutes', () => {
    expect(taskFocusedLabel(25)).toBe('Focused for 25m');
    expect(taskFocusedLabel(60)).toBe('Focused for 1h');
    expect(taskFocusedLabel(95)).toBe('Focused for 1h 35m');
  });

  it('shows nothing when no usable focus time is recorded', () => {
    for (const value of [undefined, 0, -5, 1.5, Number.NaN, '30']) {
      expect(taskFocusedLabel(value)).toBeNull();
    }
  });
});

describe('taskRepeatDetail', () => {
  const today = '2026-12-25';

  it('adds nothing to a plain rule or a task that does not repeat', () => {
    expect(taskRepeatDetail(undefined, today)).toBeNull();
    expect(taskRepeatDetail({ freq: 'daily', interval: 1 }, today)).toBeNull();
  });

  it('states the interval, end, and remaining count', () => {
    expect(taskRepeatDetail({ freq: 'monthly', interval: 3, count: 1 }, today)).toBe(
      'Every 3 months · 1 occurrence left',
    );
    expect(taskRepeatDetail({ freq: 'daily', interval: 1, endsOn: '2026-12-31' }, today)).toBe(
      'Every day · until Dec 31',
    );
  });

  it('leaves out unreadable parts of a synced rule', () => {
    expect(
      taskRepeatDetail({ freq: 'weekly', interval: 'x', byDay: 'MO', endsOn: 'soon' }, today),
    ).toBeNull();
    expect(taskRepeatDetail({ freq: 'hourly', interval: 2 }, today)).toBeNull();
  });
});
