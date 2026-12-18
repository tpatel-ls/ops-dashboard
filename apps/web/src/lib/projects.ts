'use client';

import { bumpVersion, getDb, getDeviceId, localDay, newId } from '@ops-dashboard/core';
import type {
  ChecklistItem,
  Milestone,
  NamedChecklist,
  Project,
  ProjectKind,
  Task,
} from '@ops-dashboard/core';
import { patchRecord } from './records';
import { enqueueOp } from './sync-queue';

export interface CreateProjectOptions {
  color?: string;
  kind?: ProjectKind;
  domainId?: string;
  orgId?: string;
  description?: string;
  dueDate?: string;
}

const DEFAULT_COLORS = [
  'oklch(0.7 0.16 150)',
  'oklch(0.72 0.16 60)',
  'oklch(0.65 0.18 280)',
  'oklch(0.7 0.18 30)',
  'oklch(0.62 0.16 200)',
  'oklch(0.68 0.18 350)',
];

const PROJECT_KINDS = new Set<ProjectKind>(['project', 'area', 'retainer']);
const PROJECT_STATUSES = new Set<Project['status']>(['active', 'paused', 'done', 'archived']);
const MAX_PROJECT_NAME_LENGTH = 500;
const MAX_PROJECT_COLOR_LENGTH = 100;
const MAX_PROJECT_DESCRIPTION_LENGTH = 4_000;
const MAX_PROJECT_ICON_LENGTH = 100;
const MAX_PROJECT_REFERENCE_LENGTH = 128;
const MAX_PROJECT_MILESTONES = 100;
const MAX_PROJECT_CHECKLISTS = 50;
const MAX_PROJECT_CHECKLIST_ITEMS = 100;
const MAX_PROJECT_NESTED_ID_LENGTH = 128;
const MAX_PROJECT_NESTED_TEXT_LENGTH = 500;

/**
 * Kind a project is grouped under on the Projects board.
 *
 * The board renders one group per known kind and nothing else, so a project
 * whose `kind` is missing or unrecognised was in no group and simply never
 * appeared. Postgres only requires `kind` to be non-null text, and synced rows
 * reach Dexie through `fromRow` without validation, so such rows are possible
 * (for example a kind added by a newer version). Fall back to `project`, the
 * column's default, so the record stays visible and editable.
 */
export function projectBoardKind(kind: unknown): ProjectKind {
  return typeof kind === 'string' && PROJECT_KINDS.has(kind as ProjectKind)
    ? (kind as ProjectKind)
    : 'project';
}

/**
 * Whether `status` is one this build has a label for.
 *
 * Postgres stores `status` as plain text with a default but no check
 * constraint, and synced rows are not validated, so a status a newer version
 * added can reach Dexie. Status chips looked the label up by the raw value and
 * rendered empty for such a project.
 */
export function isProjectStatus(status: unknown): status is Project['status'] {
  return typeof status === 'string' && PROJECT_STATUSES.has(status as Project['status']);
}

/**
 * Milestones a view can show and resave. A synced `dueAt` can be a timestamp;
 * it is read as the local day it resolves to (the form the write validator
 * accepts) rather than dropped, because a dropped milestone vanished from the
 * project and the next toggle saved the list without it.
 */
export function safeProjectMilestones(value: unknown): Milestone[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const milestones: Milestone[] = [];
  for (const milestone of value.slice(0, MAX_PROJECT_MILESTONES) as unknown[]) {
    if (
      !milestone ||
      typeof milestone !== 'object' ||
      typeof (milestone as Milestone).id !== 'string' ||
      typeof (milestone as Milestone).title !== 'string' ||
      typeof (milestone as Milestone).done !== 'boolean'
    ) {
      continue;
    }
    const id = (milestone as Milestone).id.trim();
    const title = (milestone as Milestone).title.trim();
    const { dueAt } = milestone as Milestone;
    const dueDay = localDay(dueAt);
    if (
      !id ||
      !title ||
      !withinCharacters(id, MAX_PROJECT_NESTED_ID_LENGTH) ||
      !withinCharacters(title, MAX_PROJECT_NESTED_TEXT_LENGTH) ||
      seen.has(id) ||
      (dueAt !== undefined && !dueDay)
    ) {
      continue;
    }
    seen.add(id);
    milestones.push(
      dueAt === undefined || dueDay === dueAt
        ? (milestone as Milestone)
        : { ...(milestone as Milestone), dueAt: dueDay },
    );
  }
  return milestones;
}

export function safeProjectChecklists(value: unknown): NamedChecklist[] {
  if (!Array.isArray(value)) return [];
  const seenChecklists = new Set<string>();
  return value.slice(0, MAX_PROJECT_CHECKLISTS).filter((checklist): checklist is NamedChecklist => {
    if (
      !checklist ||
      typeof checklist !== 'object' ||
      typeof (checklist as NamedChecklist).id !== 'string' ||
      typeof (checklist as NamedChecklist).name !== 'string' ||
      !Array.isArray((checklist as NamedChecklist).items)
    ) {
      return false;
    }
    const id = (checklist as NamedChecklist).id.trim();
    const name = (checklist as NamedChecklist).name.trim();
    if (
      !id ||
      !name ||
      !withinCharacters(id, MAX_PROJECT_NESTED_ID_LENGTH) ||
      !withinCharacters(name, MAX_PROJECT_NESTED_TEXT_LENGTH) ||
      checklist.items.length > MAX_PROJECT_CHECKLIST_ITEMS ||
      seenChecklists.has(id)
    )
      return false;

    const seenItems = new Set<string>();
    const validItems = (checklist as NamedChecklist).items.every((item: ChecklistItem) => {
      if (
        !item ||
        typeof item.id !== 'string' ||
        typeof item.text !== 'string' ||
        typeof item.done !== 'boolean'
      ) {
        return false;
      }
      const itemId = item.id.trim();
      const text = item.text.trim();
      if (
        !itemId ||
        !text ||
        !withinCharacters(itemId, MAX_PROJECT_NESTED_ID_LENGTH) ||
        !withinCharacters(text, MAX_PROJECT_NESTED_TEXT_LENGTH) ||
        seenItems.has(itemId)
      )
        return false;
      seenItems.add(itemId);
      return true;
    });
    if (!validItems) return false;
    seenChecklists.add(id);
    return true;
  });
}

function projectName(value: string): string {
  const normalized = value.trim();
  if (!normalized) throw new Error('Project name is required.');
  if (Array.from(normalized).length > MAX_PROJECT_NAME_LENGTH) {
    throw new Error('Project name must contain at most 500 characters.');
  }
  return normalized;
}

function withinCharacters(value: string, limit: number): boolean {
  return Array.from(value).length <= limit;
}

function normalizeProjectOptions(opts: CreateProjectOptions): CreateProjectOptions {
  const normalized = { ...opts };
  if (normalized.kind !== undefined && !PROJECT_KINDS.has(normalized.kind)) {
    throw new Error('Project kind must be valid.');
  }
  if (normalized.color !== undefined) {
    if (typeof normalized.color !== 'string') throw new Error('Project metadata must be valid.');
    normalized.color = normalized.color.trim();
    if (!normalized.color) throw new Error('Project color is required.');
    if (!withinCharacters(normalized.color, MAX_PROJECT_COLOR_LENGTH)) {
      throw new Error('Project metadata must be valid.');
    }
  }
  for (const [key, limit, label] of [
    ['domainId', MAX_PROJECT_REFERENCE_LENGTH, 'Project domain link'],
    ['orgId', MAX_PROJECT_REFERENCE_LENGTH, 'Project organization link'],
    ['description', MAX_PROJECT_DESCRIPTION_LENGTH, 'Project description'],
  ] as const) {
    if (normalized[key] !== undefined) {
      if (typeof normalized[key] !== 'string') throw new Error('Project metadata must be valid.');
      normalized[key] = normalized[key].trim() || undefined;
      if (normalized[key] && !withinCharacters(normalized[key], limit)) {
        throw new Error(`${label} must contain at most ${limit} characters.`);
      }
    }
  }
  if (normalized.dueDate !== undefined) {
    if (typeof normalized.dueDate !== 'string') {
      throw new Error('Project due date must be a valid calendar date.');
    }
    normalized.dueDate = normalized.dueDate.trim();
    if (localDay(normalized.dueDate) !== normalized.dueDate) {
      throw new Error('Project due date must be a valid calendar date.');
    }
  }
  return normalized;
}

function normalizeProjectPatch(patch: Partial<Project>): Partial<Project> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'name')) {
    if (typeof normalized.name !== 'string' || !normalized.name.trim()) {
      throw new Error('Project name is required.');
    }
    normalized.name = projectName(normalized.name);
  }
  if (normalized.kind !== undefined && !PROJECT_KINDS.has(normalized.kind)) {
    throw new Error('Project kind must be valid.');
  }
  if (normalized.status !== undefined && !PROJECT_STATUSES.has(normalized.status)) {
    throw new Error('Project status must be valid.');
  }
  if (Object.hasOwn(normalized, 'color')) {
    if (typeof normalized.color !== 'string' || !normalized.color.trim()) {
      throw new Error('Project color is required.');
    }
    normalized.color = normalized.color.trim();
    if (!withinCharacters(normalized.color, MAX_PROJECT_COLOR_LENGTH)) {
      throw new Error('Project metadata must be valid.');
    }
  }
  for (const [key, limit, label] of [
    ['icon', MAX_PROJECT_ICON_LENGTH, 'Project icon'],
    ['domainId', MAX_PROJECT_REFERENCE_LENGTH, 'Project domain link'],
    ['orgId', MAX_PROJECT_REFERENCE_LENGTH, 'Project organization link'],
    ['description', MAX_PROJECT_DESCRIPTION_LENGTH, 'Project description'],
  ] as const) {
    if (normalized[key] !== undefined) {
      if (typeof normalized[key] !== 'string') throw new Error('Project metadata must be valid.');
      normalized[key] = normalized[key].trim() || undefined;
      if (normalized[key] && !withinCharacters(normalized[key], limit)) {
        throw new Error(`${label} must contain at most ${limit} characters.`);
      }
    }
  }
  for (const key of ['startDate', 'dueDate'] as const) {
    if (
      normalized[key] !== undefined &&
      (typeof normalized[key] !== 'string' || localDay(normalized[key]) !== normalized[key])
    ) {
      throw new Error(`Project ${key} must be a valid calendar date.`);
    }
  }
  if (
    normalized.lastWorkedAt !== undefined &&
    (typeof normalized.lastWorkedAt !== 'string' ||
      !normalized.lastWorkedAt.trim() ||
      !Number.isFinite(Date.parse(normalized.lastWorkedAt)))
  ) {
    throw new Error('Project last worked time must be valid.');
  }
  if (normalized.lastWorkedAt !== undefined) {
    normalized.lastWorkedAt = new Date(Date.parse(normalized.lastWorkedAt)).toISOString();
  }
  if (
    normalized.retainerResetDay !== undefined &&
    (!Number.isInteger(normalized.retainerResetDay) ||
      normalized.retainerResetDay < 1 ||
      normalized.retainerResetDay > 28)
  ) {
    throw new Error('Project retainer reset day must be from 1 to 28.');
  }
  if (Object.hasOwn(normalized, 'milestones')) {
    if (!Array.isArray(normalized.milestones)) {
      throw new Error('Project milestones must be valid.');
    }
    if (normalized.milestones.length > MAX_PROJECT_MILESTONES) {
      throw new Error('Project milestones must contain at most 100 entries.');
    }
    const seen = new Set<string>();
    normalized.milestones = normalized.milestones.map((milestone) => {
      if (
        !milestone ||
        typeof milestone !== 'object' ||
        typeof milestone.id !== 'string' ||
        typeof milestone.title !== 'string' ||
        typeof milestone.done !== 'boolean'
      ) {
        throw new Error('Project milestones must be valid.');
      }
      const id = milestone.id.trim();
      const title = milestone.title.trim();
      if (!withinCharacters(title, MAX_PROJECT_NESTED_TEXT_LENGTH)) {
        throw new Error(
          `Milestone title must contain at most ${MAX_PROJECT_NESTED_TEXT_LENGTH} characters.`,
        );
      }
      if (
        !id ||
        !title ||
        !withinCharacters(id, MAX_PROJECT_NESTED_ID_LENGTH) ||
        seen.has(id) ||
        (milestone.dueAt !== undefined && localDay(milestone.dueAt) !== milestone.dueAt)
      ) {
        throw new Error('Project milestones must be valid.');
      }
      seen.add(id);
      return {
        id,
        title,
        done: milestone.done,
        ...(milestone.dueAt ? { dueAt: milestone.dueAt } : {}),
      };
    });
  }
  if (Object.hasOwn(normalized, 'checklists')) {
    if (!Array.isArray(normalized.checklists)) {
      throw new Error('Project checklists must be valid.');
    }
    if (normalized.checklists.length > MAX_PROJECT_CHECKLISTS) {
      throw new Error('Project checklists must contain at most 50 entries.');
    }
    const seenLists = new Set<string>();
    normalized.checklists = normalized.checklists.map((checklist) => {
      if (
        !checklist ||
        typeof checklist !== 'object' ||
        typeof checklist.id !== 'string' ||
        typeof checklist.name !== 'string' ||
        !Array.isArray(checklist.items)
      ) {
        throw new Error('Project checklists must be valid.');
      }
      const id = checklist.id.trim();
      const name = checklist.name.trim();
      if (!withinCharacters(name, MAX_PROJECT_NESTED_TEXT_LENGTH)) {
        throw new Error(
          `Checklist name must contain at most ${MAX_PROJECT_NESTED_TEXT_LENGTH} characters.`,
        );
      }
      if (checklist.items.length > MAX_PROJECT_CHECKLIST_ITEMS) {
        throw new Error(`A checklist must contain at most ${MAX_PROJECT_CHECKLIST_ITEMS} items.`);
      }
      if (
        !id ||
        !name ||
        !withinCharacters(id, MAX_PROJECT_NESTED_ID_LENGTH) ||
        seenLists.has(id)
      ) {
        throw new Error('Project checklists must be valid.');
      }
      seenLists.add(id);
      const seenItems = new Set<string>();
      const items = checklist.items.map((item) => {
        if (
          !item ||
          typeof item !== 'object' ||
          typeof item.id !== 'string' ||
          typeof item.text !== 'string' ||
          typeof item.done !== 'boolean'
        ) {
          throw new Error('Project checklists must be valid.');
        }
        const itemId = item.id.trim();
        const text = item.text.trim();
        if (!withinCharacters(text, MAX_PROJECT_NESTED_TEXT_LENGTH)) {
          throw new Error(
            `Checklist item must contain at most ${MAX_PROJECT_NESTED_TEXT_LENGTH} characters.`,
          );
        }
        if (
          !itemId ||
          !text ||
          !withinCharacters(itemId, MAX_PROJECT_NESTED_ID_LENGTH) ||
          seenItems.has(itemId)
        ) {
          throw new Error('Project checklists must be valid.');
        }
        seenItems.add(itemId);
        return { id: itemId, text, done: item.done };
      });
      return { id, name, items };
    });
  }
  return normalized;
}

export interface ProjectTaskProgress {
  open: number;
  done: number;
  total: number;
  percent: number;
}

export function projectTaskProgress(tasks: Task[], projectId: string): ProjectTaskProgress {
  const live = tasks.filter(
    (task) => task.projectId === projectId && !task.deletedAt && task.status !== 'archived',
  );
  const done = live.filter((task) => task.status === 'done').length;
  const open = live.length - done;
  return {
    open,
    done,
    total: live.length,
    percent: live.length > 0 ? Math.round((done / live.length) * 100) : 0,
  };
}

export async function createProject(
  name: string,
  opts: CreateProjectOptions = {},
): Promise<Project> {
  const normalizedName = projectName(name);
  const fields = normalizeProjectOptions(opts);

  const db = getDb();
  const count = await db.projects.count();
  const now = new Date().toISOString();
  const project: Project = {
    id: newId(),
    name: normalizedName,
    color: fields.color ?? DEFAULT_COLORS[count % DEFAULT_COLORS.length] ?? DEFAULT_COLORS[0]!,
    kind: fields.kind ?? 'project',
    status: 'active',
    ...(fields.domainId ? { domainId: fields.domainId } : {}),
    ...(fields.orgId ? { orgId: fields.orgId } : {}),
    ...(fields.description ? { description: fields.description } : {}),
    ...(fields.dueDate ? { dueDate: fields.dueDate } : {}),
    milestones: [],
    checklists: [],
    createdAt: now,
    updatedAt: now,
    version: 1,
    deviceId: getDeviceId(),
  };
  await db.projects.put(project);
  await enqueueOp({ table: 'projects', recordId: project.id, op: 'put', payload: project });
  return project;
}

export async function renameProject(id: string, name: string): Promise<void> {
  const normalizedName = projectName(name);

  const db = getDb();
  const existing = await db.projects.get(id);
  if (!existing || existing.deletedAt) return;
  if (existing.name === normalizedName) return;
  const next = bumpVersion<Project>({
    ...existing,
    name: normalizedName,
  });
  await db.projects.put(next);
  await enqueueOp({ table: 'projects', recordId: id, op: 'put', payload: next });
}

/**
 * A synced row can hold either date as a timestamp. Compare the local days the
 * values resolve to: a raw string compare put "2026-08-20" before
 * "2026-08-20T23:00:00.000Z" and refused a due date on the start day.
 */
function assertProjectDateRange(project: Pick<Project, 'startDate' | 'dueDate'>): void {
  const startDay = localDay(project.startDate);
  const dueDay = localDay(project.dueDate);
  if (startDay && dueDay && dueDay < startDay) {
    throw new Error('Project due date must not precede its start date.');
  }
}

export function updateProject(id: string, patch: Partial<Project>) {
  const fields = normalizeProjectPatch(patch);
  if (!Object.hasOwn(fields, 'startDate') && !Object.hasOwn(fields, 'dueDate')) {
    return patchRecord<Project>('projects', id, fields);
  }
  return updateProjectDates(id, fields);
}

async function updateProjectDates(id: string, fields: Partial<Project>) {
  const existing = await getDb().projects.get(id);
  if (!existing || existing.deletedAt) return null;
  assertProjectDateRange({ ...existing, ...fields });
  return patchRecord<Project>('projects', id, fields);
}

export async function archiveProject(id: string): Promise<void> {
  const db = getDb();
  const existing = await db.projects.get(id);
  if (!existing || existing.deletedAt || existing.archivedAt) return;
  const now = new Date().toISOString();
  const next = bumpVersion<Project>({
    ...existing,
    archivedAt: now,
  });
  await db.projects.put(next);
  await enqueueOp({ table: 'projects', recordId: id, op: 'put', payload: next });
}
