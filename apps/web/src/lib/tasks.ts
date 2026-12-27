'use client';

import {
  bumpVersion,
  getDb,
  getDeviceId,
  localDay,
  newId,
  parseQuickAdd,
  projectNextTask,
  quickAddToTask,
} from '@ops-dashboard/core';
import type {
  ChecklistItem,
  ParsedQuickAdd,
  Project,
  RecurrenceRule,
  Reminder,
  Task,
  TaskStatus,
} from '@ops-dashboard/core';
import { addDays, differenceInCalendarDays } from 'date-fns';
import { enqueueOp } from './sync-queue';
import { timeBlockOnDay } from './task-dates';
import { normalizeStringList } from './string-list';

const TASK_STATUSES = new Set<TaskStatus>([
  'backlog',
  'todo',
  'doing',
  'blocked',
  'done',
  'archived',
]);
const RECURRENCE_FREQUENCIES = new Set<RecurrenceRule['freq']>([
  'daily',
  'weekly',
  'monthly',
  'yearly',
]);
const RECURRENCE_DAYS = new Set<NonNullable<RecurrenceRule['byDay']>[number]>([
  'MO',
  'TU',
  'WE',
  'TH',
  'FR',
  'SA',
  'SU',
]);
const MAX_TASK_TITLE_LENGTH = 500;
// The title was bounded but the fields around it were not. These mirror the
// limits the sibling modules already use for the same shapes: 4000 for prose
// (a project description, a work log note), 128 for a foreign key, and the
// 128/500 pair projects and content already apply to a checklist entry.
const MAX_TASK_NOTES_LENGTH = 4_000;
const MAX_TASK_REFERENCE_LENGTH = 128;
const MAX_TASK_CHECKLIST_ITEMS = 100;
const MAX_TASK_CHECKLIST_ID_LENGTH = 128;
const MAX_TASK_CHECKLIST_TEXT_LENGTH = 500;
const MAX_TASK_REMINDERS = 100;

export function safeChecklistItems(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, MAX_TASK_CHECKLIST_ITEMS).filter((item): item is ChecklistItem => {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof (item as ChecklistItem).id !== 'string' ||
      typeof (item as ChecklistItem).text !== 'string' ||
      typeof (item as ChecklistItem).done !== 'boolean'
    ) {
      return false;
    }
    const id = (item as ChecklistItem).id.trim();
    const text = (item as ChecklistItem).text.trim();
    if (
      !id ||
      !text ||
      Array.from(id).length > MAX_TASK_CHECKLIST_ID_LENGTH ||
      Array.from(text).length > MAX_TASK_CHECKLIST_TEXT_LENGTH ||
      seen.has(id)
    )
      return false;
    seen.add(id);
    return true;
  });
}

export function safeTaskReminders(value: unknown): Reminder[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.slice(0, MAX_TASK_REMINDERS).filter((reminder): reminder is Reminder => {
    if (
      !reminder ||
      typeof reminder !== 'object' ||
      typeof (reminder as Reminder).id !== 'string' ||
      typeof (reminder as Reminder).taskId !== 'string' ||
      typeof (reminder as Reminder).triggerAt !== 'string' ||
      typeof (reminder as Reminder).delivered !== 'boolean'
    ) {
      return false;
    }
    const id = (reminder as Reminder).id.trim();
    const taskId = (reminder as Reminder).taskId.trim();
    const triggerAt = (reminder as Reminder).triggerAt;
    if (
      !id ||
      !taskId ||
      Array.from(id).length > MAX_TASK_REFERENCE_LENGTH ||
      Array.from(taskId).length > MAX_TASK_REFERENCE_LENGTH ||
      !Number.isFinite(Date.parse(triggerAt)) ||
      ((reminder as Reminder).offsetMinutes !== undefined &&
        !Number.isSafeInteger((reminder as Reminder).offsetMinutes)) ||
      seen.has(id)
    )
      return false;
    seen.add(id);
    return true;
  });
}

function normalizedTaskTitle(value: string): string {
  const title = value.trim();
  if (!title) throw new Error('Task title is required.');
  if (Array.from(title).length > MAX_TASK_TITLE_LENGTH) {
    throw new Error('Task title must contain at most 500 characters.');
  }
  return title;
}

export function availableTask(task: Task | undefined): Task | null {
  return task && !task.deletedAt ? task : null;
}

function assertTaskStatus(value: unknown): asserts value is TaskStatus {
  if (typeof value !== 'string' || !TASK_STATUSES.has(value as TaskStatus)) {
    throw new Error('Task status must be valid.');
  }
}

function nextTaskOrder(previous: number | undefined): number {
  if (previous === undefined || !Number.isSafeInteger(previous)) return 1;
  const next = previous + 1;
  return Number.isSafeInteger(next) ? next : 1;
}

function normalizeTaskCollections(patch: Partial<Task>): void {
  if (Object.hasOwn(patch, 'tags')) {
    patch.tags = normalizeStringList(patch.tags, 'Task tags must be valid.', {
      caseInsensitive: true,
    });
  }
  if (Object.hasOwn(patch, 'checklist')) {
    if (!Array.isArray(patch.checklist)) throw new Error('Task checklist must be valid.');
    if (patch.checklist.length > MAX_TASK_CHECKLIST_ITEMS) {
      throw new Error('Task checklist must contain at most 100 items.');
    }
    const seen = new Set<string>();
    patch.checklist = patch.checklist.map((item) => {
      if (
        !item ||
        typeof item !== 'object' ||
        typeof item.id !== 'string' ||
        typeof item.text !== 'string' ||
        typeof item.done !== 'boolean'
      ) {
        throw new Error('Task checklist must be valid.');
      }
      const id = item.id.trim();
      const text = item.text.trim();
      if (!id || !text || seen.has(id) || Array.from(id).length > MAX_TASK_CHECKLIST_ID_LENGTH) {
        throw new Error('Task checklist must be valid.');
      }
      // The drawer shows this verbatim after "Could not save that change.",
      // and the text is what the user typed, so name the limit to cut it to.
      if (Array.from(text).length > MAX_TASK_CHECKLIST_TEXT_LENGTH) {
        throw new Error(
          `Task checklist step must contain at most ${MAX_TASK_CHECKLIST_TEXT_LENGTH} characters.`,
        );
      }
      seen.add(id);
      return { id, text, done: item.done };
    });
  }
}

function normalizeTaskRecurrence(patch: Partial<Task>): void {
  if (!Object.hasOwn(patch, 'recurrence') || patch.recurrence === undefined) return;
  const value = patch.recurrence;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Task recurrence must be valid.');
  }
  if (
    !RECURRENCE_FREQUENCIES.has(value.freq) ||
    !Number.isSafeInteger(value.interval) ||
    value.interval < 1
  ) {
    throw new Error('Task recurrence must be valid.');
  }
  let byDay: RecurrenceRule['byDay'];
  if (value.byDay !== undefined) {
    if (!Array.isArray(value.byDay) || value.byDay.some((day) => !RECURRENCE_DAYS.has(day))) {
      throw new Error('Task recurrence must be valid.');
    }
    byDay = [...new Set(value.byDay)];
  }
  if (value.endsOn !== undefined && localDay(value.endsOn) !== value.endsOn) {
    throw new Error('Task recurrence end date must be valid.');
  }
  if (value.count !== undefined && (!Number.isSafeInteger(value.count) || value.count < 1)) {
    throw new Error('Task recurrence count must be a positive integer.');
  }
  if (
    value.monthDay !== undefined &&
    (!Number.isSafeInteger(value.monthDay) || value.monthDay < 1 || value.monthDay > 31)
  ) {
    throw new Error('Task recurrence must be valid.');
  }
  patch.recurrence = {
    freq: value.freq,
    interval: value.interval,
    ...(byDay !== undefined ? { byDay } : {}),
    ...(value.endsOn !== undefined ? { endsOn: value.endsOn } : {}),
    ...(value.count !== undefined ? { count: value.count } : {}),
    ...(value.monthDay !== undefined ? { monthDay: value.monthDay } : {}),
  };
}

function normalizeTaskReminders(patch: Partial<Task>, ownerTaskId: string): void {
  if (!Object.hasOwn(patch, 'reminders')) return;
  if (!Array.isArray(patch.reminders)) throw new Error('Task reminders must be valid.');
  if (patch.reminders.length > MAX_TASK_REMINDERS) {
    throw new Error('Task reminders must contain at most 100 items.');
  }
  const seen = new Set<string>();
  patch.reminders = patch.reminders.map((reminder) => {
    if (
      !reminder ||
      typeof reminder !== 'object' ||
      typeof reminder.id !== 'string' ||
      typeof reminder.taskId !== 'string' ||
      typeof reminder.triggerAt !== 'string' ||
      typeof reminder.delivered !== 'boolean'
    ) {
      throw new Error('Task reminders must be valid.');
    }
    const id = reminder.id.trim();
    const timestamp = Date.parse(reminder.triggerAt);
    if (
      !id ||
      !Number.isFinite(timestamp) ||
      seen.has(id) ||
      Array.from(id).length > MAX_TASK_REFERENCE_LENGTH
    ) {
      throw new Error('Task reminders must be valid.');
    }
    if (reminder.offsetMinutes !== undefined && !Number.isSafeInteger(reminder.offsetMinutes)) {
      throw new Error('Task reminder offset must be an integer.');
    }
    seen.add(id);
    return {
      id,
      taskId: ownerTaskId,
      triggerAt: new Date(timestamp).toISOString(),
      delivered: reminder.delivered,
      ...(reminder.offsetMinutes !== undefined ? { offsetMinutes: reminder.offsetMinutes } : {}),
    };
  });
}

function assertTaskFields(patch: Partial<Task>, ownerTaskId: string): void {
  normalizeTaskCollections(patch);
  normalizeTaskRecurrence(patch);
  normalizeTaskReminders(patch, ownerTaskId);
  if (patch.notes !== undefined) {
    if (typeof patch.notes !== 'string') throw new Error('Task notes must be valid.');
    patch.notes = patch.notes.trim() || undefined;
    if (patch.notes && Array.from(patch.notes).length > MAX_TASK_NOTES_LENGTH) {
      throw new Error('Task notes must contain at most 4000 characters.');
    }
  }
  for (const key of ['projectId', 'orgId', 'domainId', 'contentId', 'parentId'] as const) {
    const value = patch[key];
    if (value !== undefined) {
      if (typeof value !== 'string') throw new Error('Task references must be valid.');
      patch[key] = value.trim() || undefined;
      const reference = patch[key];
      if (reference && Array.from(reference).length > MAX_TASK_REFERENCE_LENGTH) {
        throw new Error('Task references must be valid.');
      }
    }
  }
  if (patch.scheduledFor !== undefined && localDay(patch.scheduledFor) !== patch.scheduledFor) {
    throw new Error('Task schedule must be a valid calendar day.');
  }
  for (const key of ['startAt', 'endAt', 'dueAt'] as const) {
    const value = patch[key];
    if (
      value !== undefined &&
      (typeof value !== 'string' || !value.trim() || !Number.isFinite(Date.parse(value)))
    ) {
      throw new Error(`Task ${key} must be a valid date.`);
    }
    if (value !== undefined) patch[key] = new Date(Date.parse(value)).toISOString();
  }
  // The drawer shows this message verbatim, so name the field as the user sees it.
  for (const [key, label] of [
    ['estimateMinutes', 'estimate'],
    ['actualMinutes', 'actual time'],
  ] as const) {
    const value = patch[key];
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      throw new Error(`Task ${label} must be a whole number of minutes, 0 or more.`);
    }
  }
  if (patch.order !== undefined && !Number.isFinite(patch.order)) {
    throw new Error('Task order must be finite.');
  }
  if (patch.status !== undefined) assertTaskStatus(patch.status);
  if (
    patch.priority !== undefined &&
    (!Number.isInteger(patch.priority) || patch.priority < 0 || patch.priority > 3)
  ) {
    throw new Error('Task priority must be an integer from 0 to 3.');
  }
  if (patch.starred !== undefined && typeof patch.starred !== 'boolean') {
    throw new Error('Task starred state must be boolean.');
  }
}

function assertTaskTimeRange(task: Pick<Task, 'startAt' | 'endAt'>): void {
  if (!task.startAt || !task.endAt) return;
  const start = Date.parse(task.startAt);
  const end = Date.parse(task.endAt);
  if (Number.isFinite(start) && Number.isFinite(end) && end <= start) {
    throw new Error('Task end time must be after its start time.');
  }
}

function assertTaskRecurrenceRange(
  task: Pick<Task, 'scheduledFor' | 'startAt' | 'dueAt' | 'recurrence'>,
): void {
  // A stored rule synced with a timestamp end is read by its local day, as
  // shouldGenerateNext reads it. Comparing the raw string used the UTC date,
  // which refused a move onto the last day east of UTC and let a move past the
  // end through west of it.
  const endsOn = localDay(task.recurrence?.endsOn);
  if (!endsOn) return;
  const anchor = localDay(task.scheduledFor) ?? localDay(task.startAt) ?? localDay(task.dueAt);
  if (anchor && endsOn < anchor) {
    throw new Error('Task recurrence end date cannot precede its first occurrence.');
  }
}

/**
 * A caller that picks the day (the work logger's Today / Tomorrow / date
 * choice) overrides `scheduledFor`, but a time typed in the title ("Call Bob
 * at 3pm") was still parsed onto the day chrono chose. The task then sat on
 * the picked day on the week board and on another day in the calendar and
 * Today rail, and its parsed due time could already be overdue. Keep the
 * typed time on the picked day, as rescheduling does.
 */
function moveParsedTimeToDay(parsed: ParsedQuickAdd, overrides: Partial<Task>): void {
  const day = overrides.scheduledFor;
  if (!day || !parsed.startAt || day === parsed.scheduledFor) return;
  if (overrides.startAt !== undefined || overrides.endAt !== undefined) return;
  const moved = timeBlockOnDay(parsed, day);
  if (!moved.startAt) return;
  if (parsed.dueAt === parsed.startAt && overrides.dueAt === undefined)
    parsed.dueAt = moved.startAt;
  parsed.startAt = moved.startAt;
  if (moved.endAt) parsed.endAt = moved.endAt;
}

/** Add a task straight into a project, inheriting its domain and org lane. */
export function addTaskToProject(
  input: string,
  project: Project,
  overrides: Partial<Task> = {},
): Promise<Task> {
  return addTask(input, {
    ...overrides,
    projectId: project.id,
    domainId: project.domainId,
    orgId: project.orgId,
  });
}

export async function addTask(input: string, overrides: Partial<Task> = {}): Promise<Task> {
  const parsed = parseQuickAdd(input);
  parsed.title = normalizedTaskTitle(parsed.title);
  const mutableOverrides = { ...overrides };
  for (const key of [
    'id',
    'title',
    'createdAt',
    'updatedAt',
    'version',
    'deviceId',
    'deletedAt',
  ] as const) {
    delete mutableOverrides[key];
  }
  const id = newId();
  assertTaskFields(mutableOverrides, id);
  moveParsedTimeToDay(parsed, mutableOverrides);
  const candidate = { ...parsed, ...mutableOverrides };
  assertTaskTimeRange(candidate);
  assertTaskRecurrenceRange(candidate);
  const db = getDb();
  const last = await db.tasks.orderBy('order').last();
  const order = nextTaskOrder(last?.order);
  const task: Task = {
    ...quickAddToTask(parsed, { id, deviceId: getDeviceId(), order }),
    ...mutableOverrides,
  };
  // Adding straight into the board's Done column creates a finished task.
  // setTaskStatus stamps completedAt, but this path did not, so the briefing,
  // daily review, and activity heatmap never counted it as done.
  if (task.status === 'done' && !task.completedAt) task.completedAt = task.createdAt;
  await db.tasks.put(task);
  await enqueueOp({ table: 'tasks', recordId: task.id, op: 'put', payload: task });
  return task;
}

export async function updateTask(id: string, patch: Partial<Task>): Promise<void> {
  const mutablePatch = { ...patch };
  if (mutablePatch.title !== undefined) {
    if (typeof mutablePatch.title !== 'string') throw new Error('Task title is required.');
    mutablePatch.title = normalizedTaskTitle(mutablePatch.title);
  }
  assertTaskFields(mutablePatch, id);
  const db = getDb();
  const existing = await db.tasks.get(id);
  if (!existing || existing.deletedAt) return;
  if (Object.hasOwn(mutablePatch, 'startAt') || Object.hasOwn(mutablePatch, 'endAt')) {
    assertTaskTimeRange({ ...existing, ...mutablePatch });
  }
  // Check the repeat's end only when this change can move it past the task's
  // day. Synced rows are not validated, so a task can already end before its
  // day, and checking every save refused even a new title or a star on it.
  if (
    ['scheduledFor', 'startAt', 'dueAt', 'recurrence'].some((key) =>
      Object.hasOwn(mutablePatch, key),
    )
  ) {
    assertTaskRecurrenceRange({ ...existing, ...mutablePatch });
  }
  for (const key of ['id', 'createdAt', 'updatedAt', 'version', 'deviceId', 'deletedAt'] as const) {
    delete mutablePatch[key];
  }
  const changed = Object.entries(mutablePatch).some(
    ([key, value]) => !Object.is((existing as Task & Record<string, unknown>)[key], value),
  );
  if (!changed) return;
  const merged = bumpVersion<Task>({
    ...existing,
    ...mutablePatch,
  });
  await db.tasks.put(merged);
  await enqueueOp({ table: 'tasks', recordId: id, op: 'put', payload: merged });
}

export async function setTaskStatus(id: string, status: Task['status']): Promise<void> {
  assertTaskStatus(status);
  const db = getDb();
  const existing = await db.tasks.get(id);
  if (!existing || existing.deletedAt) return;
  if (existing.status === status) return;
  const now = new Date().toISOString();
  const next = bumpVersion<Task>({
    ...existing,
    status,
    ...(status === 'done' ? { completedAt: now } : { completedAt: undefined }),
  });
  await db.tasks.put(next);
  await enqueueOp({ table: 'tasks', recordId: id, op: 'put', payload: next });

  if (status === 'done' && existing.recurrence) {
    const projected = projectNextTask(existing);
    if (projected && !(await nextOccurrenceExists(existing, projected))) {
      const last = await db.tasks.orderBy('order').last();
      const newTaskId = newId();
      const reminders = projectRecurringReminders(existing, projected, newTaskId);
      const newTask: Task = {
        ...projected,
        id: newTaskId,
        reminders,
        order: nextTaskOrder(last?.order),
        deviceId: getDeviceId(),
      };
      await db.tasks.put(newTask);
      if (reminders.length > 0) await db.reminders.bulkPut(reminders);
      await enqueueOp({ table: 'tasks', recordId: newTask.id, op: 'put', payload: newTask });
    }
  }
}

/**
 * Whether completing `task` already created `projected`. The done checkbox in
 * the task list, board, and project view toggles back to todo, and the task
 * keeps its recurrence, so ticking it off, unticking it, and ticking it again
 * created the next occurrence twice. Match on what projection copies: the
 * day, title, project, and rule (not its count, which projection lowers).
 */
async function nextOccurrenceExists(task: Task, projected: Task): Promise<boolean> {
  if (!projected.scheduledFor) return false;
  const sameDay = await getDb()
    .tasks.where('scheduledFor')
    .equals(projected.scheduledFor)
    .toArray();
  return sameDay.some(
    (other) =>
      other.id !== task.id &&
      !other.deletedAt &&
      other.title === projected.title &&
      other.projectId === projected.projectId &&
      other.recurrence?.freq === task.recurrence?.freq &&
      other.recurrence?.interval === task.recurrence?.interval &&
      JSON.stringify(other.recurrence?.byDay) === JSON.stringify(task.recurrence?.byDay),
  );
}

function recurrenceAnchor(task: Task): number | undefined {
  // Read scheduledFor as its local day: a synced one can be a full timestamp,
  // and appending a clock time to that made it unparseable.
  const scheduledDay = localDay(task.scheduledFor);
  const value = scheduledDay ? `${scheduledDay}T00:00:00` : (task.startAt ?? task.dueAt);
  if (!value) return undefined;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

/**
 * The previous occurrence's reminders, shifted onto the next one.
 *
 * Completing an overdue occurrence projects the next one from its own day,
 * which can still be in the past, and a reminder carried onto it was already
 * due, so it went off within seconds of the user ticking the task off. A
 * shifted time that has passed is kept on the task, so later occurrences
 * still carry it forward, but is stored as delivered so it never fires.
 */
export function projectRecurringReminders(
  previous: Task,
  projected: Task,
  taskId: string,
  now: Date = new Date(),
): Reminder[] {
  const previousAnchor = recurrenceAnchor(previous);
  const nextAnchor = recurrenceAnchor(projected);
  if (previousAnchor === undefined || nextAnchor === undefined) return [];
  const dayShift = differenceInCalendarDays(new Date(nextAnchor), new Date(previousAnchor));

  return safeTaskReminders(previous.reminders).flatMap((reminder) => {
    const trigger = Date.parse(reminder.triggerAt);
    if (!Number.isFinite(trigger)) return [];
    const shiftedTrigger = addDays(new Date(trigger), dayShift);
    if (!Number.isFinite(shiftedTrigger.getTime())) return [];
    return [
      {
        ...reminder,
        id: newId(),
        taskId,
        triggerAt: shiftedTrigger.toISOString(),
        delivered: shiftedTrigger.getTime() <= now.getTime(),
      },
    ];
  });
}

export async function softDeleteTask(id: string): Promise<void> {
  const db = getDb();
  const existing = await db.tasks.get(id);
  if (!existing || existing.deletedAt) return;
  const now = new Date().toISOString();
  const tomb = bumpVersion<Task>({
    ...existing,
    deletedAt: now,
  });
  await db.tasks.put(tomb);
  await enqueueOp({ table: 'tasks', recordId: id, op: 'delete', payload: tomb });
}

export async function rescheduleTask(id: string, scheduledFor: string | undefined): Promise<void> {
  if (!scheduledFor) {
    await updateTask(id, { scheduledFor: undefined });
    return;
  }
  const existing = await getDb().tasks.get(id);
  await updateTask(id, {
    scheduledFor,
    ...(existing ? timeBlockOnDay(existing, scheduledFor) : {}),
  });
}

export async function setChecklist(id: string, checklist: ChecklistItem[]): Promise<void> {
  await updateTask(id, { checklist });
}
