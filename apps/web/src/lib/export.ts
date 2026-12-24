'use client';

import { format, parseISO } from 'date-fns';
import { bumpVersion, getDb, localDay } from '@ops-dashboard/core';
import type { Project, SyncMeta, Task, Whiteboard } from '@ops-dashboard/core';
import { compareTasks, safeTaskTags } from './task-query';
import { enqueueOp } from './sync-queue';
import { storedDocument } from './whiteboards';

export interface OpsExport {
  version: 1;
  exportedAt: string;
  tasks: Task[];
  projects: Project[];
  whiteboards: Whiteboard[];
}

function isRecordWithId(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const id = (value as { id?: unknown }).id;
  return typeof id === 'string' && Boolean(id) && id === id.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isUsableString(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && value === value.trim();
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value) && Number.isFinite(Date.parse(value));
}

function hasValidSyncMetadata(value: Record<string, unknown>): boolean {
  return (
    isRecordWithId(value) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt) &&
    Number.isSafeInteger(value.version) &&
    (value.version as number) >= 0 &&
    isUsableString(value.deviceId) &&
    (value.deletedAt === undefined || isTimestamp(value.deletedAt))
  );
}

function isStringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every(isUsableString) && new Set(value).size === value.length
  );
}

function isOptionalUsableString(value: unknown): boolean {
  return value === undefined || isUsableString(value);
}

function isOptionalTimestamp(value: unknown): boolean {
  return value === undefined || isTimestamp(value);
}

function isOptionalCalendarDay(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && localDay(value) === value);
}

function isOptionalNonNegativeInteger(value: unknown): boolean {
  return value === undefined || (Number.isSafeInteger(value) && (value as number) >= 0);
}

function hasValidTaskTimeRange(value: Record<string, unknown>): boolean {
  if (value.startAt === undefined || value.endAt === undefined) return true;
  return Date.parse(value.endAt as string) > Date.parse(value.startAt as string);
}

const RECURRENCE_FREQUENCIES = new Set(['daily', 'weekly', 'monthly', 'yearly']);
const RECURRENCE_DAYS = new Set(['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']);

function isRecurrence(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return (
    typeof value.freq === 'string' &&
    RECURRENCE_FREQUENCIES.has(value.freq) &&
    Number.isSafeInteger(value.interval) &&
    (value.interval as number) >= 1 &&
    (value.byDay === undefined ||
      (Array.isArray(value.byDay) &&
        value.byDay.every((day) => typeof day === 'string' && RECURRENCE_DAYS.has(day)) &&
        new Set(value.byDay).size === value.byDay.length)) &&
    isOptionalCalendarDay(value.endsOn) &&
    (value.count === undefined ||
      (Number.isSafeInteger(value.count) && (value.count as number) >= 1)) &&
    (value.monthDay === undefined ||
      (Number.isSafeInteger(value.monthDay) &&
        (value.monthDay as number) >= 1 &&
        (value.monthDay as number) <= 31))
  );
}

function isChecklistItem(value: unknown): boolean {
  return (
    isRecord(value) &&
    isUsableString(value.id) &&
    isUsableString(value.text) &&
    typeof value.done === 'boolean'
  );
}

function isReminder(value: unknown): boolean {
  return (
    isRecord(value) &&
    isUsableString(value.id) &&
    isUsableString(value.taskId) &&
    isTimestamp(value.triggerAt) &&
    typeof value.delivered === 'boolean' &&
    (value.offsetMinutes === undefined || Number.isSafeInteger(value.offsetMinutes))
  );
}

const TASK_STATUSES = new Set(['backlog', 'todo', 'doing', 'blocked', 'done', 'archived']);

function isTaskRecord(value: unknown): boolean {
  if (!isRecord(value) || !hasValidSyncMetadata(value)) return false;
  return (
    isUsableString(value.title) &&
    typeof value.status === 'string' &&
    TASK_STATUSES.has(value.status) &&
    Number.isInteger(value.priority) &&
    (value.priority as number) >= 0 &&
    (value.priority as number) <= 3 &&
    Number.isFinite(value.order) &&
    isStringList(value.tags) &&
    isOptionalUsableString(value.notes) &&
    isOptionalCalendarDay(value.scheduledFor) &&
    isOptionalTimestamp(value.dueAt) &&
    isOptionalTimestamp(value.startAt) &&
    isOptionalTimestamp(value.endAt) &&
    hasValidTaskTimeRange(value) &&
    isOptionalTimestamp(value.completedAt) &&
    isOptionalNonNegativeInteger(value.estimateMinutes) &&
    isOptionalNonNegativeInteger(value.actualMinutes) &&
    isOptionalUsableString(value.projectId) &&
    isOptionalUsableString(value.orgId) &&
    isOptionalUsableString(value.domainId) &&
    isOptionalUsableString(value.contentId) &&
    isOptionalUsableString(value.parentId) &&
    (value.starred === undefined || typeof value.starred === 'boolean') &&
    isRecurrence(value.recurrence) &&
    Array.isArray(value.reminders) &&
    value.reminders.every(isReminder) &&
    value.reminders.every((reminder) => reminder.taskId === value.id) &&
    hasUniqueIds(value.reminders) &&
    Array.isArray(value.checklist) &&
    value.checklist.every(isChecklistItem) &&
    hasUniqueIds(value.checklist)
  );
}

const PROJECT_KINDS = new Set(['project', 'area', 'retainer']);
const PROJECT_STATUSES = new Set(['active', 'paused', 'done', 'archived']);

function isMilestone(value: unknown): boolean {
  return (
    isRecord(value) &&
    isUsableString(value.id) &&
    isUsableString(value.title) &&
    typeof value.done === 'boolean' &&
    isOptionalCalendarDay(value.dueAt)
  );
}

function isNamedChecklist(value: unknown): boolean {
  return (
    isRecord(value) &&
    isUsableString(value.id) &&
    isUsableString(value.name) &&
    Array.isArray(value.items) &&
    value.items.every(isChecklistItem) &&
    hasUniqueIds(value.items)
  );
}

function isProjectRecord(value: unknown): boolean {
  if (!isRecord(value) || !hasValidSyncMetadata(value)) return false;
  return (
    isUsableString(value.name) &&
    isUsableString(value.color) &&
    typeof value.kind === 'string' &&
    PROJECT_KINDS.has(value.kind) &&
    typeof value.status === 'string' &&
    PROJECT_STATUSES.has(value.status) &&
    isOptionalUsableString(value.icon) &&
    isOptionalUsableString(value.orgId) &&
    isOptionalUsableString(value.domainId) &&
    isOptionalUsableString(value.description) &&
    isOptionalCalendarDay(value.startDate) &&
    isOptionalCalendarDay(value.dueDate) &&
    isOptionalTimestamp(value.lastWorkedAt) &&
    isOptionalTimestamp(value.archivedAt) &&
    (value.retainerResetDay === undefined ||
      (Number.isSafeInteger(value.retainerResetDay) &&
        (value.retainerResetDay as number) >= 1 &&
        (value.retainerResetDay as number) <= 28)) &&
    Array.isArray(value.milestones) &&
    value.milestones.every(isMilestone) &&
    hasUniqueIds(value.milestones) &&
    Array.isArray(value.checklists) &&
    value.checklists.every(isNamedChecklist) &&
    hasUniqueIds(value.checklists)
  );
}

function isWhiteboardRecord(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasValidSyncMetadata(value) &&
    isUsableString(value.name) &&
    Object.hasOwn(value, 'document') &&
    isStringList(value.linkedTaskIds)
  );
}

/** Identify a rejected record for the import error message. */
function describeRecord(record: unknown, index: number): string {
  const id = isRecord(record) ? record.id : undefined;
  return typeof id === 'string' && id.trim() ? `id ${id}` : `entry ${index + 1}`;
}

function hasUniqueIds(records: unknown[]): boolean {
  const ids = records.map((record) => (record as { id: string }).id);
  return new Set(ids).size === ids.length;
}

export function validateOpsExport(value: unknown): OpsExport {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Invalid export payload');
  }
  const payload = value as Partial<OpsExport>;
  if (payload.version !== 1) throw new Error('Unsupported export version');
  if (
    typeof payload.exportedAt !== 'string' ||
    !payload.exportedAt ||
    !Number.isFinite(Date.parse(payload.exportedAt))
  ) {
    throw new Error('Invalid export timestamp');
  }

  const validators = {
    tasks: isTaskRecord,
    projects: isProjectRecord,
    whiteboards: isWhiteboardRecord,
  } as const;
  for (const key of ['tasks', 'projects', 'whiteboards'] as const) {
    const records = payload[key];
    if (!Array.isArray(records)) throw new Error(`Invalid export ${key}`);
    // Name the offending record. A single row that fails validation rejects the
    // whole file, and the settings form surfaces this message verbatim, so
    // "Invalid export tasks" left the user nothing to act on.
    const invalid = records.findIndex((record) => !validators[key](record));
    if (invalid !== -1) {
      throw new Error(`Invalid export ${key}: ${describeRecord(records[invalid], invalid)}`);
    }
    if (!hasUniqueIds(records)) throw new Error(`Invalid export ${key}: duplicate ids`);
  }

  const taskIds = new Set(payload.tasks!.map((task) => task.id));
  const projectIds = new Set(payload.projects!.map((project) => project.id));
  const orphanTask = payload.tasks!.find(
    (task) => task.projectId && !projectIds.has(task.projectId),
  );
  if (orphanTask) {
    throw new Error(
      `Invalid export references: task ${orphanTask.id} points at missing project ${orphanTask.projectId}`,
    );
  }
  for (const board of payload.whiteboards!) {
    const missing = board.linkedTaskIds.find((taskId) => !taskIds.has(taskId));
    if (missing !== undefined) {
      throw new Error(
        `Invalid export references: whiteboard ${board.id} links missing task ${missing}`,
      );
    }
  }

  return payload as OpsExport;
}

/**
 * Snapshot of the three tables the export format covers.
 *
 * This is deliberately not every syncable table: organizations, domains,
 * routines, routine checks, captures, journal entries, work logs, content,
 * notifications, checklist templates, people, notes, quotes, books, and food
 * logs are all absent, because `validateOpsExport` only knows how to
 * verify these three on the way back in. Exported tasks and projects still
 * carry `orgId` and `domainId` references, but the organizations and domains
 * they name do not travel with the file. The settings copy names the three so
 * the file is not mistaken for a full backup.
 */
export async function exportAll(): Promise<OpsExport> {
  const db = getDb();
  return db.transaction('r', db.tasks, db.projects, db.whiteboards, async () => {
    const [tasks, projects, whiteboards] = await Promise.all([
      db.tasks.toArray(),
      db.projects.toArray(),
      db.whiteboards.toArray(),
    ]);
    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      tasks,
      projects,
      whiteboards,
    };
  });
}

function safeVersion(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Stamp each restored record as a new local write, above both its backup
 * version and the copy this device holds.
 *
 * A backup's records carry the versions they had when it was taken. Written
 * back as they were, an older version replaced the newer local copy, and the
 * server's sync guard then kept its own newer row and silently ignored the
 * push. This device showed the restored record while every other device kept
 * the newer one, and later edits here, counted up from the old version, were
 * dropped by the server the same way.
 */
async function restoredRecords<T extends SyncMeta>(
  table: { bulkGet(ids: string[]): Promise<Array<T | undefined>> },
  records: T[],
): Promise<T[]> {
  if (records.length === 0) return [];
  const existing = await table.bulkGet(records.map((record) => record.id));
  return records.map((record, index) =>
    bumpVersion({
      ...record,
      version: Math.max(safeVersion(record.version), safeVersion(existing[index]?.version)),
    }),
  );
}

export async function importAll(value: unknown): Promise<void> {
  const validated = validateOpsExport(value);
  // Exports taken before blank boards were stored as `{}` carry a null
  // document, which the jsonb not null column rejects on push.
  const payload = {
    ...validated,
    whiteboards: validated.whiteboards.map((board) => ({
      ...board,
      document: storedDocument(board.document),
    })),
  };
  const db = getDb();
  await db.transaction('rw', db.tasks, db.projects, db.whiteboards, db.syncOps, async () => {
    const projects = await restoredRecords(db.projects, payload.projects);
    const tasks = await restoredRecords(db.tasks, payload.tasks);
    const whiteboards = await restoredRecords(db.whiteboards, payload.whiteboards);
    await db.projects.bulkPut(projects);
    await db.tasks.bulkPut(tasks);
    await db.whiteboards.bulkPut(whiteboards);
    await Promise.all(
      (
        [
          ['projects', projects],
          ['tasks', tasks],
          ['whiteboards', whiteboards],
        ] as const
      ).flatMap(([table, records]) =>
        records.map((record) =>
          enqueueOp({
            table,
            recordId: record.id,
            op: record.deletedAt ? 'delete' : 'put',
            payload: record,
          }),
        ),
      ),
    );
  });
}

export function releaseDownloadUrl(url: string): void {
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function downloadJson(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  releaseDownloadUrl(url);
}

// `<`, `&`, and `~` are escaped too: a title such as "Fix the <details> tag"
// was read as raw HTML and dropped by renderers, "&amp;" was decoded to "&",
// and "~~old~~" rendered struck through.
function markdownInline(value: string): string {
  return value
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/([\\`*_[\]{}()#+.!|<>~&])/g, '\\$1');
}

function markdownTag(value: string): string {
  return markdownInline(value).replace(/\s/g, '-');
}

function exportDayLabel(day: string): string {
  return format(parseISO(`${day}T00:00:00`), 'EEEE, MMMM d, yyyy');
}

export function tasksToMarkdown(tasks: Task[], heading: string): string {
  const lines: string[] = [`# ${markdownInline(heading) || 'Tasks'}`, ''];
  const grouped: Record<string, Task[]> = {};
  for (const t of tasks) {
    if (t.deletedAt || t.status === 'archived') continue;
    // `scheduledFor` is normally a local calendar day, but imported and synced
    // rows can still carry a full timestamp. Normalize through `localDay` so the
    // grouping key is always `YYYY-MM-DD`; grouping on a raw timestamp made the
    // heading below format an invalid date and threw, failing the whole export.
    const k = localDay(t.scheduledFor) ?? 'unscheduled';
    grouped[k] = grouped[k] ?? [];
    grouped[k].push(t);
  }
  // The export covers every task, so it routinely spans more than one year.
  // Without the year, two different days read as the same heading.
  for (const day of Object.keys(grouped).sort()) {
    const list = grouped[day]!.sort(compareTasks);
    const label = day === 'unscheduled' ? 'Unscheduled' : exportDayLabel(day);
    lines.push(`## ${label}`, '');
    for (const t of list) {
      const box = t.status === 'done' ? '[x]' : '[ ]';
      const safeTags = safeTaskTags(t.tags);
      const tags = safeTags.length ? ` ${safeTags.map((x) => `#${markdownTag(x)}`).join(' ')}` : '';
      // Tasks are grouped by the day they are scheduled for, so a deadline on
      // another day, or on a task with no day at all, was left out entirely.
      const dueDay = localDay(t.dueAt);
      const due = dueDay && dueDay !== day ? ` (due ${exportDayLabel(dueDay)})` : '';
      lines.push(`- ${box} ${markdownInline(t.title)}${due}${tags}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

export function downloadText(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  releaseDownloadUrl(url);
}
