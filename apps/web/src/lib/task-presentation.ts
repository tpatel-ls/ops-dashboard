import { localDay } from '@ops-dashboard/core';
import type { RecurrenceRule, Task } from '@ops-dashboard/core';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { calendarInstant } from './calendar-agenda';
import { shortDayLabel } from './calendar-label';
import { countLabel } from './count-label';

export function taskPlanningTimestamp(
  task: Pick<Task, 'startAt' | 'dueAt' | 'scheduledFor'>,
): number | undefined {
  for (const value of [task.startAt, task.dueAt, task.scheduledFor]) {
    if (!value) continue;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value) && localDay(value) !== value) continue;
    const timestamp = Date.parse(value);
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return undefined;
}

export function taskResultSummary(count: number, filtered: boolean): string {
  if (count === 0) return filtered ? 'No matching tasks' : 'No tasks';
  const noun = count === 1 ? 'task' : 'tasks';
  return filtered ? `${count} matching ${noun}` : `${count} ${noun}`;
}

/**
 * Status shown beside a task in search results. Search is the one task list
 * that still includes archived tasks, so they need their own label instead of
 * reading as open, and a closed task's past date is not overdue.
 */
export function taskSearchStatus(status: Task['status']): { label: string; closed: boolean } {
  if (status === 'done') return { label: 'Done', closed: true };
  if (status === 'archived') return { label: 'Archived', closed: true };
  return { label: 'Open', closed: false };
}

export function taskDateLabel(date: string, today: string, done: boolean): string {
  if (localDay(date) !== date) return date;
  const calendarLabel = shortDayLabel(date, today);
  if (localDay(today) !== today) return calendarLabel;
  const parsed = parseISO(date);

  const offset = differenceInCalendarDays(parsed, parseISO(today));
  if (offset === 0) return 'Today';
  if (offset === 1) return 'Tomorrow';
  if (!done && offset === -1) return 'Yesterday';

  return !done && offset < -1 ? `Overdue · ${calendarLabel}` : calendarLabel;
}

/**
 * `HH:mm` for a `type="time"` input bound to a task instant.
 *
 * Returns '' when the value is missing or does not parse. date-fns `format`
 * throws `RangeError: Invalid time value` on an Invalid Date, and `startAt` /
 * `endAt` reach Dexie through sync's `fromRow`, which casts without
 * validating. Formatting one inline took the whole edit drawer down.
 */
export function taskClockTime(value: string | undefined): string {
  const instant = calendarInstant(value);
  return instant ? format(instant, 'HH:mm') : '';
}

/**
 * Local day the drawer places a typed Start time on: the scheduled day, else
 * the day the task's time block already starts on, else `today`.
 *
 * The drawer built `${scheduledFor ?? today}T${clock}` directly. "Clear date"
 * keeps the time block, so an unscheduled task can still start on another
 * day, and its new times were put on today: the start moved the block, and an
 * end landed before the start and was refused. A synced `scheduledFor` can
 * also carry a full timestamp, which made an Invalid Date that threw.
 */
export function taskClockDay(task: Pick<Task, 'scheduledFor' | 'startAt'>, today: string): string {
  return localDay(task.scheduledFor) ?? localDay(task.startAt) ?? today;
}

/**
 * Local day the drawer places a typed End time on: the start's own day, so
 * the end follows the block it closes.
 */
export function taskEndClockDay(
  task: Pick<Task, 'scheduledFor' | 'startAt'>,
  today: string,
): string {
  return localDay(task.startAt) ?? taskClockDay(task, today);
}

/**
 * Patch for a new start clock time from the drawer. Moving the start to or past
 * the current end would fail the time-range check, so the end moves with it and
 * keeps the block's previous length. Without this, rescheduling a 09:00-10:00
 * block to 14:00 meant editing the end first.
 *
 * Quick add also sets `dueAt` to the typed time, and the drawer has no due
 * field, so a due time equal to the old start follows the start (or is cleared
 * with it). Left behind, "Call Bob at 3pm" moved to 17:00 still went overdue
 * at 15:00, with nothing in the drawer to explain why.
 */
export function taskStartTimePatch(
  task: Pick<Task, 'startAt' | 'endAt' | 'dueAt'>,
  day: string,
  clock: string,
): Partial<Pick<Task, 'startAt' | 'endAt' | 'dueAt'>> {
  const previousStart = calendarInstant(task.startAt);
  const dueFollowsStart =
    previousStart !== undefined &&
    typeof task.dueAt === 'string' &&
    Date.parse(task.dueAt) === previousStart.getTime();
  if (!clock)
    return dueFollowsStart ? { startAt: undefined, dueAt: undefined } : { startAt: undefined };
  const start = new Date(`${day}T${clock}:00`);
  const startAt = start.toISOString();
  const patch: Partial<Pick<Task, 'startAt' | 'endAt' | 'dueAt'>> = { startAt };
  if (dueFollowsStart) patch.dueAt = startAt;
  const end = calendarInstant(task.endAt);
  if (!end || end.getTime() > start.getTime() || !previousStart) return patch;
  const length = end.getTime() - previousStart.getTime();
  if (length <= 0) return patch;
  return { ...patch, endAt: new Date(start.getTime() + length).toISOString() };
}

/** Reminder trigger label, or a stated fallback when the instant is unreadable. */
export function taskReminderLabel(value: string | undefined): string {
  const instant = calendarInstant(value);
  return instant ? format(instant, 'EEE d MMM HH:mm') : 'Time unavailable';
}

/**
 * Focus time recorded on a task, as shown in the drawer, or null when there is
 * none. Focus mode adds each session to `actualMinutes`, which nothing showed.
 */
export function taskFocusedLabel(minutes: unknown): string | null {
  if (typeof minutes !== 'number' || !Number.isSafeInteger(minutes) || minutes <= 0) return null;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const time = hours === 0 ? `${rest}m` : rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
  return `Focused for ${time}`;
}

/**
 * Rule for a frequency picked in the drawer's Repeat select.
 *
 * The select replaced the whole rule, so changing an imported "daily until
 * January 31" to weekly also dropped its end, and the task repeated forever.
 * The end date and remaining count hold at any frequency. The interval and
 * weekdays belong to the old one.
 */
export function taskRepeatRule(
  task: Pick<Task, 'recurrence'>,
  freq: RecurrenceRule['freq'],
): RecurrenceRule {
  const endsOn = localDay(task.recurrence?.endsOn);
  const count = task.recurrence?.count;
  return {
    freq,
    interval: 1,
    ...(endsOn ? { endsOn } : {}),
    ...(Number.isSafeInteger(count) && count! > 0 ? { count } : {}),
  };
}

const REPEAT_UNITS: Record<RecurrenceRule['freq'], string> = {
  daily: 'day',
  weekly: 'week',
  monthly: 'month',
  yearly: 'year',
};
const WEEKDAY_LABELS: Record<NonNullable<RecurrenceRule['byDay']>[number], string> = {
  MO: 'Mon',
  TU: 'Tue',
  WE: 'Wed',
  TH: 'Thu',
  FR: 'Fri',
  SA: 'Sat',
  SU: 'Sun',
};

/**
 * What a repeat rule does beyond its bare frequency, or null when the Repeat
 * select already says it all. The select shows only the frequency, so an
 * imported "every 2 weeks on Mon and Wed until January 31" read as "Weekly".
 * Synced rules are not validated, so unreadable parts are left out.
 */
export function taskRepeatDetail(rule: unknown, today: string): string | null {
  if (!rule || typeof rule !== 'object') return null;
  const { freq, interval, byDay, endsOn, count } = rule as Partial<RecurrenceRule>;
  if (typeof freq !== 'string' || !Object.hasOwn(REPEAT_UNITS, freq)) return null;
  const every = Number.isSafeInteger(interval) && interval! > 1 ? interval! : 1;
  const days =
    freq === 'weekly' && Array.isArray(byDay)
      ? Object.entries(WEEKDAY_LABELS).flatMap(([day, label]) =>
          (byDay as string[]).includes(day) ? [label] : [],
        )
      : [];
  const endDay = localDay(endsOn);
  const left = Number.isSafeInteger(count) && count! > 0 ? count! : undefined;
  if (every === 1 && days.length === 0 && !endDay && left === undefined) return null;
  const unit = REPEAT_UNITS[freq];
  return [
    `Every ${every === 1 ? unit : countLabel(every, unit)}${days.length ? ` on ${days.join(', ')}` : ''}`,
    ...(endDay ? [`until ${shortDayLabel(endDay, today)}`] : []),
    ...(left !== undefined ? [`${countLabel(left, 'occurrence')} left`] : []),
  ].join(' · ');
}
