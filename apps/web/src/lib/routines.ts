'use client';

import { getDb, isoDay, localDay, todayIso } from '@ops-dashboard/core';
import type { Routine, RoutineCheck, RoutineKind, TimeOfDay } from '@ops-dashboard/core';
import { differenceInCalendarDays } from 'date-fns';
import { countLabel } from './count-label';
import { newRecord, patchRecord, putRecord, softDeleteRecord } from './records';

// Routines validated types, formats, enums, and ranges but measured no string
// at all. These mirror the sibling modules: 200 for a short name (domains,
// organizations, whiteboards), 4000 for prose (a project description), 100 for
// a colour token, and 128 for a foreign key.
const MAX_ROUTINE_NAME_LENGTH = 200;
const MAX_ROUTINE_DESCRIPTION_LENGTH = 4_000;
const MAX_ROUTINE_COLOR_LENGTH = 100;
const MAX_ROUTINE_DOMAIN_ID_LENGTH = 128;
const TIMES_OF_DAY = new Set<TimeOfDay>(['morning', 'afternoon', 'evening', 'anytime']);
const ROUTINE_KINDS = new Set<RoutineKind>(['ongoing', 'fixed']);
const ROUTINE_CHECK_SOURCES = new Set<NonNullable<RoutineCheck['source']>>([
  'manual',
  'journal',
  'capture',
]);

function normalizeRoutinePatch(patch: Partial<Routine>): Partial<Routine> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'name')) {
    if (typeof normalized.name !== 'string') throw new Error('Routine name is required.');
    normalized.name = normalized.name.trim();
    if (!normalized.name) throw new Error('Routine name is required.');
    if (Array.from(normalized.name).length > MAX_ROUTINE_NAME_LENGTH) {
      throw new Error('Routine name must contain at most 200 characters.');
    }
  }
  if (normalized.specificTime !== undefined) {
    if (typeof normalized.specificTime !== 'string') {
      throw new Error('Routine time must use 24-hour HH:mm format.');
    }
    normalized.specificTime = normalized.specificTime.trim() || undefined;
    if (normalized.specificTime && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(normalized.specificTime)) {
      throw new Error('Routine time must use 24-hour HH:mm format.');
    }
  }
  if (
    normalized.durationDays !== undefined &&
    (!Number.isInteger(normalized.durationDays) || normalized.durationDays <= 0)
  ) {
    throw new Error('Routine duration must be a positive whole number of days.');
  }
  for (const key of ['startDate', 'endDate'] as const) {
    const value = normalized[key];
    if (
      Object.hasOwn(normalized, key) &&
      (key === 'startDate'
        ? typeof value !== 'string' || localDay(value) !== value
        : value !== undefined && localDay(value) !== value)
    ) {
      throw new Error(
        `Routine ${key === 'startDate' ? 'start date' : 'end date'} must be a valid calendar day.`,
      );
    }
  }
  if (Object.hasOwn(normalized, 'timeOfDay') && !TIMES_OF_DAY.has(normalized.timeOfDay!)) {
    throw new Error('Routine time of day must be valid.');
  }
  if (Object.hasOwn(normalized, 'kind') && !ROUTINE_KINDS.has(normalized.kind!)) {
    throw new Error('Routine kind must be valid.');
  }
  if (Object.hasOwn(normalized, 'notify') && typeof normalized.notify !== 'boolean') {
    throw new Error('Routine notification preference must be boolean.');
  }
  if (Object.hasOwn(normalized, 'order') && !Number.isFinite(normalized.order)) {
    throw new Error('Routine order must be finite.');
  }
  for (const [key, limit] of [
    ['description', MAX_ROUTINE_DESCRIPTION_LENGTH],
    ['domainId', MAX_ROUTINE_DOMAIN_ID_LENGTH],
    ['color', MAX_ROUTINE_COLOR_LENGTH],
  ] as const) {
    if (normalized[key] === undefined) continue;
    if (typeof normalized[key] !== 'string') throw new Error('Routine details must be valid.');
    normalized[key] = normalized[key].trim() || undefined;
    const value = normalized[key];
    if (value && Array.from(value).length > limit) {
      throw new Error('Routine details must be valid.');
    }
  }
  return normalized;
}

export interface CreateRoutineInput {
  name: string;
  description?: string;
  timeOfDay?: TimeOfDay;
  specificTime?: string;
  notify?: boolean;
  domainId?: string;
  kind?: RoutineKind;
  durationDays?: number;
  startDate?: string;
  color?: string;
  order?: number;
}

/**
 * Length of a fixed routine in days, or undefined when it has none.
 *
 * `normalizeRoutinePatch` rejects a `durationDays` that is not a positive
 * integer, but synced rows reach Dexie through `fromRow`, which casts without
 * validating. The progress badge tested the field for truthiness, which lets a
 * negative or fractional value through, so a corrupt routine rendered
 * "day -5 / -5" instead of falling back to the ongoing badge.
 */
export function fixedRoutineDuration(
  routine: Pick<Routine, 'kind' | 'durationDays'>,
): number | undefined {
  if (routine.kind !== 'fixed') return undefined;
  const days = routine.durationDays;
  return Number.isInteger(days) && days! > 0 ? days : undefined;
}

/** Calendar days elapsed since a routine started, or null for invalid dates. */
export function routineElapsedDays(startDate: string, today: string): number | null {
  if (localDay(startDate) !== startDate || localDay(today) !== today) return null;
  return differenceInCalendarDays(new Date(`${today}T00:00:00`), new Date(`${startDate}T00:00:00`));
}

/**
 * Progress badge for a fixed routine, or undefined when it has no readable
 * length or start day (the view then shows "ongoing").
 *
 * The day count was clamped to the length, so a 30-day routine that ended two
 * months ago still read "day 30 / 30" every day, as if it were on its last day.
 */
export function fixedRoutineProgressLabel(
  routine: Pick<Routine, 'kind' | 'durationDays' | 'startDate'>,
  today: string,
): string | undefined {
  const durationDays = fixedRoutineDuration(routine);
  if (durationDays === undefined) return undefined;
  // Sync can deliver the start as a timestamp; isRoutineActiveOn already reads
  // it by local day, so the badge must too or it vanishes for that routine.
  const startDay = localDay(routine.startDate);
  const elapsedDays = startDay ? routineElapsedDays(startDay, today) : null;
  if (elapsedDays === null) return undefined;
  if (elapsedDays >= durationDays) return `finished · ${countLabel(durationDays, 'day')}`;
  return `day ${Math.max(0, elapsedDays) + 1} / ${durationDays}`;
}

export function addDaysISO(iso: string, days: number): string {
  if (localDay(iso) !== iso || !Number.isInteger(days)) {
    throw new Error('Routine date must be a valid calendar day.');
  }
  const [y, m, d] = iso.split('-').map(Number);
  // The multi-argument Date constructor remaps years 0 through 99 to
  // 1900 through 1999. Build from an epoch and set the full year explicitly
  // so valid padded calendar years remain unchanged.
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  date.setDate(date.getDate() + days);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('Routine date calculation is out of range.');
  }
  return isoDay(date);
}

export function createRoutine(input: CreateRoutineInput): Promise<Routine> {
  const startDate = input.startDate ?? todayIso();
  const fields = normalizeRoutinePatch({
    name: input.name,
    description: input.description,
    timeOfDay: input.timeOfDay ?? 'anytime',
    specificTime: input.specificTime,
    notify: input.notify ?? false,
    domainId: input.domainId,
    kind: input.kind ?? 'ongoing',
    durationDays: input.durationDays,
    startDate,
    color: input.color,
    order: input.order ?? Date.now(),
  });
  const kind = fields.kind!;
  if (kind === 'fixed' && fields.durationDays === undefined) {
    throw new Error('Fixed routines require a duration.');
  }
  const durationDays = kind === 'fixed' ? fields.durationDays : undefined;
  const endDate =
    kind === 'fixed' && durationDays ? addDaysISO(fields.startDate!, durationDays - 1) : undefined;
  return putRecord(
    'routines',
    newRecord<Routine>({
      name: fields.name!,
      ...(fields.description ? { description: fields.description } : {}),
      timeOfDay: fields.timeOfDay!,
      ...(fields.specificTime ? { specificTime: fields.specificTime } : {}),
      notify: fields.notify!,
      ...(fields.domainId ? { domainId: fields.domainId } : {}),
      kind,
      ...(durationDays ? { durationDays } : {}),
      startDate: fields.startDate!,
      ...(endDate ? { endDate } : {}),
      ...(fields.color ? { color: fields.color } : {}),
      order: fields.order!,
    }),
  );
}

export function updateRoutine(id: string, patch: Partial<Routine>) {
  const fields = normalizeRoutinePatch(patch);
  const changesSchedule = ['kind', 'startDate', 'durationDays', 'endDate'].some((key) =>
    Object.hasOwn(fields, key),
  );
  if (!changesSchedule) return patchRecord<Routine>('routines', id, fields);

  return updateRoutineSchedule(id, fields);
}

async function updateRoutineSchedule(id: string, fields: Partial<Routine>) {
  const existing = await getDb().routines.get(id);
  if (!existing || existing.deletedAt) return null;
  const kind = fields.kind ?? existing.kind;
  const startDate = fields.startDate ?? existing.startDate;
  // normalizeRoutinePatch already rejects a bad duration supplied in the patch,
  // but one inherited from the stored row is unvalidated: fromRow casts synced
  // rows without checking. A negative duration passed the truthiness test below
  // and produced an endDate before startDate, which makes toggleRoutineCheck
  // reject every date and leaves the routine permanently un-checkable.
  const requestedDuration = fields.durationDays ?? existing.durationDays;
  const durationDays =
    Number.isInteger(requestedDuration) && requestedDuration! > 0 ? requestedDuration : undefined;
  if (kind === 'fixed' && durationDays === undefined) {
    throw new Error('Fixed routines require a duration.');
  }
  fields.durationDays = kind === 'fixed' ? durationDays : undefined;
  fields.endDate =
    kind === 'fixed' && durationDays ? addDaysISO(startDate, durationDays - 1) : undefined;
  return patchRecord<Routine>('routines', id, fields);
}

export const archiveRoutine = (id: string) =>
  patchRecord<Routine>('routines', id, { archivedAt: new Date().toISOString() });

/**
 * Put an archived routine back in use. Its checks were never removed, so its
 * history comes back with it. The explicit undefined is sent as null, which
 * clears the archive date on other devices too.
 */
export const restoreRoutine = (id: string) =>
  patchRecord<Routine>('routines', id, { archivedAt: undefined });

export const deleteRoutine = (id: string) => softDeleteRecord<Routine>('routines', id);

/**
 * Whether a routine can be checked in on `day`: on or after its start day and,
 * for a fixed routine, on or before its end day.
 *
 * Resolve the stored bounds rather than requiring them to already be
 * date-only. `startDate` and `endDate` are written date-only, but synced rows
 * reach Dexie through `fromRow`, which casts without validating, so one can
 * arrive as an instant. Demanding the literal form there rejected every date
 * and left the routine permanently un-checkable, the same dead end a bad
 * stored duration used to cause. A bound that resolves to no day at all is
 * still unusable.
 */
export function isRoutineActiveOn(
  routine: Pick<Routine, 'startDate' | 'endDate'>,
  day: string,
): boolean {
  const startDate = localDay(routine.startDate);
  const endDate = routine.endDate ? localDay(routine.endDate) : undefined;
  return Boolean(
    startDate && day >= startDate && (routine.endDate === undefined || (endDate && day <= endDate)),
  );
}

/**
 * Set whether a routine is checked off on a given day.
 *
 * A day normally has one check record, but check ids are random, so two
 * devices that each check a routine off while offline leave two once they
 * sync. `isRoutineDoneOn` counts the day as done while any of them is, and
 * unchecking cleared only the first, so the routine could not be unchecked.
 * A synced check can also store its date as an instant, which an exact match
 * on the day missed, so days are compared through `localDay` here too.
 */
export async function toggleRoutineCheck(
  routineId: string,
  date: string,
  done: boolean,
  source: 'manual' | 'journal' | 'capture' = 'manual',
): Promise<void> {
  if (typeof routineId !== 'string' || !routineId.trim()) {
    throw new Error('Routine check target must be valid.');
  }
  if (localDay(date) !== date) {
    throw new Error('Routine check date must be a valid calendar day.');
  }
  if (typeof done !== 'boolean') throw new Error('Routine check state must be boolean.');
  if (!ROUTINE_CHECK_SOURCES.has(source)) {
    throw new Error('Routine check source must be valid.');
  }
  const normalizedRoutineId = routineId.trim();
  const db = getDb();
  const routine = await db.routines.get(normalizedRoutineId);
  if (!routine || routine.deletedAt || routine.archivedAt) {
    throw new Error('Routine is not available for check-ins.');
  }
  if (!isRoutineActiveOn(routine, date)) {
    throw new Error('Routine is not active on this date.');
  }
  const routineChecks = await db.routineChecks
    .where('routineId')
    .equals(normalizedRoutineId)
    .toArray();
  const existing = routineChecks.filter(
    (check) => !check.deletedAt && localDay(check.date) === date,
  );
  // Already checked off. A journal entry that mentions a routine checks it
  // again, which replaced the time and source of the user's own check, or
  // marked a second record done when the first one listed was not.
  if (done && existing.some((check) => check.done)) return;
  const completedAt = done ? new Date().toISOString() : undefined;
  if (existing.length > 0) {
    // One done record is enough to check the day off; clearing it takes all.
    const targets = done ? existing.slice(0, 1) : existing.filter((check) => check.done);
    for (const check of targets) {
      await patchRecord<RoutineCheck>('routineChecks', check.id, {
        done,
        completedAt: completedAt as RoutineCheck['completedAt'],
        source,
      });
    }
  } else {
    await putRecord(
      'routineChecks',
      newRecord<RoutineCheck>({
        routineId: normalizedRoutineId,
        date,
        done,
        ...(completedAt ? { completedAt } : {}),
        source,
      }),
    );
  }
}

/**
 * Whether `routineId` is checked off on the local calendar day `day`.
 *
 * Comparing `check.date` to the day with `===` only matches a check already
 * stored date-only. A check synced from another device reaches Dexie through
 * `fromRow`, which casts without validating, so it can carry an instant; that
 * check read as not done and the routine offered to be completed again.
 */
export function isRoutineDoneOn(checks: RoutineCheck[], routineId: string, day: string): boolean {
  return checks.some(
    (check) =>
      check.routineId === routineId &&
      check.done &&
      !check.deletedAt &&
      localDay(check.date) === day,
  );
}

/**
 * Consecutive done-days ending today (or yesterday if today is not done yet).
 *
 * `routineChecks.date` is meant to be a date-only local day and the write path
 * enforces that, but synced rows reach Dexie through `fromRow`, which casts
 * without validating. Dropping a check whose date arrived as a timestamp broke
 * the streak at that day and reported a shorter run than the user had kept, so
 * every stored day is resolved through `localDay` instead.
 */
export function computeStreak(checks: RoutineCheck[], today = todayIso()): number {
  if (localDay(today) !== today) return 0;
  const done = new Set(
    checks
      .filter((check) => check.done && !check.deletedAt)
      .map((check) => localDay(check.date))
      .filter((day): day is string => Boolean(day)),
  );
  let streak = 0;
  let cursor = today;
  if (!done.has(cursor)) cursor = addDaysISO(cursor, -1);
  while (done.has(cursor)) {
    streak += 1;
    cursor = addDaysISO(cursor, -1);
  }
  return streak;
}
