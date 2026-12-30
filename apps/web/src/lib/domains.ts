'use client';

import type { Domain, Project, Task } from '@ops-dashboard/core';
import { newRecord, patchRecord, putRecord } from './records';
import { compareText } from './compare-text';

const MAX_DOMAIN_NAME_LENGTH = 200;
const MAX_DOMAIN_COLOR_LENGTH = 100;
const MAX_DOMAIN_ICON_LENGTH = 100;
const MAX_DOMAIN_DESCRIPTION_LENGTH = 4_000;

export function compareDomains(
  left: Pick<Domain, 'id' | 'name' | 'order'>,
  right: Pick<Domain, 'id' | 'name' | 'order'>,
): number {
  const leftValid = typeof left.order === 'number' && Number.isFinite(left.order);
  const rightValid = typeof right.order === 'number' && Number.isFinite(right.order);
  if (leftValid && rightValid && left.order !== right.order) return left.order - right.order;
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  const nameOrder = compareText(left.name, right.name);
  return nameOrder !== 0 ? nameOrder : compareText(left.id, right.id);
}

function normalizeDomainPatch(patch: Partial<Domain>): Partial<Domain> {
  const normalized = { ...patch };
  if (Object.hasOwn(normalized, 'name')) {
    if (typeof normalized.name !== 'string') throw new Error('Domain name is required.');
    normalized.name = normalized.name.trim();
    if (!normalized.name) throw new Error('Domain name is required.');
    if (Array.from(normalized.name).length > MAX_DOMAIN_NAME_LENGTH) {
      throw new Error('Domain name must contain at most 200 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'color')) {
    if (typeof normalized.color !== 'string') throw new Error('Domain color is required.');
    normalized.color = normalized.color.trim();
    if (!normalized.color) throw new Error('Domain color is required.');
    if (Array.from(normalized.color).length > MAX_DOMAIN_COLOR_LENGTH) {
      throw new Error('Domain color must contain at most 100 characters.');
    }
  }
  if (Object.hasOwn(normalized, 'order') && !Number.isFinite(normalized.order)) {
    throw new Error('Domain order must be finite.');
  }
  for (const [key, limit, label] of [
    ['icon', MAX_DOMAIN_ICON_LENGTH, 'Domain icon'],
    ['description', MAX_DOMAIN_DESCRIPTION_LENGTH, 'Domain description'],
  ] as const) {
    if (normalized[key] !== undefined) {
      if (typeof normalized[key] !== 'string') throw new Error('Domain metadata must be valid.');
      normalized[key] = normalized[key].trim() || undefined;
      if (normalized[key] && Array.from(normalized[key]).length > limit) {
        throw new Error(`${label} must contain at most ${limit} characters.`);
      }
    }
  }
  return normalized;
}

export interface DomainWorkCounts {
  projects: number;
  tasks: number;
}

export function countDomainWork(
  domainId: string,
  projects: Project[],
  tasks: Task[],
): DomainWorkCounts {
  const activeProjects = projects.filter(
    (project) =>
      !project.deletedAt &&
      !project.archivedAt &&
      project.status !== 'done' &&
      project.status !== 'archived',
  );
  const projectById = new Map(projects.map((project) => [project.id, project]));
  const activeProjectIds = new Set(activeProjects.map((project) => project.id));
  const projectDomain = new Map(activeProjects.map((project) => [project.id, project.domainId]));
  const openTasks = tasks.filter((task) => {
    const project = task.projectId ? projectById.get(task.projectId) : undefined;
    if (project && !activeProjectIds.has(project.id)) return false;
    return (
      !task.deletedAt &&
      task.status !== 'done' &&
      task.status !== 'archived' &&
      (task.domainId ?? (task.projectId ? projectDomain.get(task.projectId) : undefined)) ===
        domainId
    );
  });

  return {
    projects: activeProjects.filter((project) => project.domainId === domainId).length,
    tasks: openTasks.length,
  };
}

export function createDomain(input: {
  name: string;
  color: string;
  icon?: string;
  description?: string;
  order?: number;
}): Promise<Domain> {
  const fields = normalizeDomainPatch({
    name: input.name,
    color: input.color,
    icon: input.icon,
    description: input.description,
    order: input.order ?? Date.now(),
  });

  return putRecord(
    'domains',
    newRecord<Domain>({
      name: fields.name!,
      color: fields.color!,
      ...(fields.icon ? { icon: fields.icon } : {}),
      ...(fields.description ? { description: fields.description } : {}),
      order: fields.order!,
    }),
  );
}

export const updateDomain = (id: string, patch: Partial<Domain>) =>
  patchRecord<Domain>('domains', id, normalizeDomainPatch(patch));

export const archiveDomain = (id: string) =>
  patchRecord<Domain>('domains', id, { archivedAt: new Date().toISOString() });

/** An explicit undefined, which `toRow` sends as null to clear it elsewhere. */
export const restoreDomain = (id: string) =>
  patchRecord<Domain>('domains', id, { archivedAt: undefined });
