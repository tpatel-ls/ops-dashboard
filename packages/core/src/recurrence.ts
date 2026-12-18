import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  differenceInCalendarDays,
  getDaysInMonth,
  isValid,
  parseISO,
} from 'date-fns';
import type { RecurrenceRule, Task } from './types';
import { isoDay, localDay } from './dates';

const DAY_INDEX: Record<NonNullable<RecurrenceRule['byDay']>[number], number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

/**
 * The day of the month a monthly or yearly series falls on: the recorded day
 * when a shorter month clamped `from` off it, else the day `from` is on. A
 * recorded day is ignored once the task was moved to another day.
 */
function seriesDay(rule: RecurrenceRule, from: Date): number {
  const day = rule.monthDay;
  if (day === undefined || !Number.isSafeInteger(day) || day < 1 || day > 31) {
    return from.getDate();
  }
  return from.getDate() === Math.min(day, getDaysInMonth(from)) ? day : from.getDate();
}

/**
 * Moves a date-fns month step back onto the series day where the month allows.
 * `addMonths` clamps Jan 31 to Feb 28, and each occurrence anchors on the one
 * before it, so without this a series on the 31st stayed on the 28th for good.
 */
function onSeriesDay(date: Date, day: number): Date {
  if (!isValid(date) || date.getDate() >= day) return date;
  const next = new Date(date);
  next.setDate(Math.min(day, getDaysInMonth(date)));
  return next;
}

export function nextOccurrence(rule: RecurrenceRule, from: Date): Date {
  const interval = Number.isFinite(rule.interval) ? Math.max(1, Math.floor(rule.interval)) : 1;
  if (rule.freq === 'daily') return addDays(from, interval);
  if (rule.freq === 'monthly') return onSeriesDay(addMonths(from, interval), seriesDay(rule, from));
  if (rule.freq === 'yearly') return onSeriesDay(addYears(from, interval), seriesDay(rule, from));
  if (rule.freq === 'weekly') {
    if (!Array.isArray(rule.byDay) || rule.byDay.length === 0) {
      return addWeeks(from, interval);
    }
    const allowed = [
      ...new Set(
        rule.byDay
          .map((day) => (DAY_INDEX as Record<string, number | undefined>)[day])
          .filter((day): day is number => day !== undefined),
      ),
    ].sort((a, b) => a - b);
    const laterThisWeek = allowed.find((day) => day > from.getDay());
    if (interval === 1 && laterThisWeek !== undefined) {
      return addDays(from, laterThisWeek - from.getDay());
    }
    const firstAllowed = allowed[0];
    if (firstAllowed === undefined) return addWeeks(from, interval);
    return addDays(from, interval * 7 - from.getDay() + firstAllowed);
  }
  return new Date(Number.NaN);
}

export function shouldGenerateNext(rule: RecurrenceRule, count: number, next: Date): boolean {
  if (!isValid(next)) return false;
  if (rule.endsOn) {
    // endsOn is a local calendar day, so a timed occurrence later on that day
    // is still eligible. A synced timestamp is read as the day it resolves to;
    // requiring the literal form ended the series at once, however far off
    // the end was. Only a value that names no day stops it.
    const endDay = localDay(rule.endsOn);
    if (!endDay || isoDay(next) > endDay) return false;
  }
  if (rule.count !== undefined) {
    if (!Number.isSafeInteger(rule.count) || rule.count <= 0) return false;
    if (!Number.isSafeInteger(count) || count < 0 || count >= rule.count) return false;
  }
  return true;
}

function validIso(value: Date): string | undefined {
  return isValid(value) ? value.toISOString() : undefined;
}

function parseValidInstant(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  const parsed = parseISO(value);
  return isValid(parsed) ? parsed : undefined;
}

function recurrenceAnchor(task: Task, fallback: Date): Date | undefined {
  // A synced scheduledFor can be a full timestamp, so read it as its local day
  // rather than requiring the date-only form.
  const scheduledDay = localDay(task.scheduledFor);
  if (scheduledDay) return parseISO(`${scheduledDay}T00:00:00`);
  const start = parseValidInstant(task.startAt);
  if (start) return start;
  const due = parseValidInstant(task.dueAt);
  if (due) return due;
  return task.scheduledFor || task.startAt || task.dueAt ? undefined : fallback;
}

export function projectNextTask(task: Task, now: Date = new Date()): Task | null {
  if (!task.recurrence) return null;
  const anchor = recurrenceAnchor(task, now);
  if (!anchor || !isValid(now)) return null;
  const next = nextOccurrence(task.recurrence, anchor);
  if (!isValid(next)) return null;
  if (!shouldGenerateNext(task.recurrence, 1, next)) return null;
  const isoDate = isoDay(next);
  const startAtSource = parseValidInstant(task.startAt);
  const parsedEndAt = parseValidInstant(task.endAt);
  const offsetMs =
    startAtSource && parsedEndAt ? parsedEndAt.getTime() - startAtSource.getTime() : 0;
  const nextStart = new Date(next);
  if (startAtSource) {
    nextStart.setHours(
      startAtSource.getHours(),
      startAtSource.getMinutes(),
      startAtSource.getSeconds(),
      startAtSource.getMilliseconds(),
    );
  }
  const startAt = startAtSource ? validIso(nextStart) : undefined;
  const nextEnd = startAt && offsetMs > 0 ? new Date(parseISO(startAt).getTime() + offsetMs) : null;
  const endAt = nextEnd ? validIso(nextEnd) : undefined;
  const dueAtSource = parseValidInstant(task.dueAt);
  const nextDue = new Date(next);
  if (dueAtSource) {
    nextDue.setDate(nextDue.getDate() + differenceInCalendarDays(dueAtSource, anchor));
    nextDue.setHours(
      dueAtSource.getHours(),
      dueAtSource.getMinutes(),
      dueAtSource.getSeconds(),
      dueAtSource.getMilliseconds(),
    );
  }
  const dueAt = dueAtSource ? validIso(nextDue) : undefined;
  const nowIso = now.toISOString();
  // Record the series day only while a shorter month holds an occurrence off it.
  const rule: RecurrenceRule = { ...task.recurrence };
  delete rule.monthDay;
  const day =
    rule.freq === 'monthly' || rule.freq === 'yearly' ? seriesDay(task.recurrence, anchor) : 0;
  const clampedDay = day && next.getDate() !== day ? { monthDay: day } : {};
  const recurrence =
    rule.count === undefined
      ? { ...rule, ...clampedDay }
      : { ...rule, ...clampedDay, count: rule.count - 1 };
  const checklist = Array.isArray(task.checklist) ? task.checklist : [];
  const projected: Task = {
    ...task,
    id: '',
    status: 'todo',
    checklist: checklist
      .filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          typeof item.id === 'string' &&
          typeof item.text === 'string' &&
          typeof item.done === 'boolean',
      )
      .map((item) => ({ ...item, done: false })),
    scheduledFor: isoDate,
    recurrence,
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
  };
  delete projected.completedAt;
  delete projected.actualMinutes;
  if (startAt) projected.startAt = startAt;
  else delete projected.startAt;
  if (endAt) projected.endAt = endAt;
  else delete projected.endAt;
  if (dueAt) projected.dueAt = dueAt;
  else delete projected.dueAt;
  return projected;
}
