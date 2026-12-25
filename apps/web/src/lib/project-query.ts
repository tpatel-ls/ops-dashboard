import { differenceInDays, isValid, parseISO } from 'date-fns';
import { localDay, type Project } from '@ops-dashboard/core';
import { compareText } from './compare-text';

export type ProjectSort = 'name' | 'due' | 'recent';

export function isActiveProject(project: Project): boolean {
  return Boolean(
    !project.deletedAt &&
    !project.archivedAt &&
    project.status !== 'done' &&
    project.status !== 'archived',
  );
}

function projectSearchText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US');
}

export function matchesProjectSearch(project: Project, query: string): boolean {
  const needle = projectSearchText(query.trim());
  if (!needle) return true;
  return [project.name, project.description]
    .filter((value): value is string => typeof value === 'string' && Boolean(value))
    .some((value) => projectSearchText(value).includes(needle));
}

/**
 * Whether a project has gone more than `slippingDays` whole days without
 * logged work. Missing or unparseable timestamps count as slipping: they are
 * no evidence of recent work. The projects board and the Today rail share this
 * so the same setting flags the same projects in both places.
 */
export function projectIsSlipping(
  lastWorkedAt: string | undefined,
  slippingDays: number,
  now: Date = new Date(),
): boolean {
  if (!lastWorkedAt) return true;
  const lastWorked = parseISO(lastWorkedAt);
  if (!isValid(lastWorked)) return true;
  return differenceInDays(now, lastWorked) > slippingDays;
}

/**
 * Longest quiet first, for the list of slipping projects. A project with no
 * logged work has been quiet since it was created, so a brand new one does not
 * outrank one left alone for months. Unreadable timestamps sort first: like
 * `projectIsSlipping`, they are no evidence of recent work.
 */
export function compareProjectsByQuiet(a: Project, b: Project): number {
  const quietSince = (project: Project): number => {
    for (const value of [project.lastWorkedAt, project.createdAt]) {
      const timestamp = value ? Date.parse(value) : Number.NaN;
      if (Number.isFinite(timestamp)) return timestamp;
    }
    return 0;
  };
  return quietSince(a) - quietSince(b) || compareProjects(a, b, 'name');
}

/** Name-only match for pickers that show just the project name. */
export function matchesProjectName(project: Pick<Project, 'name'>, query: string): boolean {
  const needle = projectSearchText(query.trim());
  return !needle || projectSearchText(project.name).includes(needle);
}

function compareOptionalDates(a?: string, b?: string, descending = false): number {
  if (a && !b) return -1;
  if (!a && b) return 1;
  if (!a || !b) return 0;
  return descending ? b.localeCompare(a) : a.localeCompare(b);
}

function compareRecentTimestamps(a?: string, b?: string): number {
  const aTimestamp = a ? Date.parse(a) : Number.NaN;
  const bTimestamp = b ? Date.parse(b) : Number.NaN;
  const hasA = Number.isFinite(aTimestamp);
  const hasB = Number.isFinite(bTimestamp);
  if (hasA && !hasB) return -1;
  if (!hasA && hasB) return 1;
  return hasA && hasB ? bTimestamp - aTimestamp : 0;
}

export function compareProjects(a: Project, b: Project, sort: ProjectSort): number {
  if (sort === 'due') {
    const dueOrder = compareOptionalDates(localDay(a.dueDate), localDay(b.dueDate));
    if (dueOrder !== 0) return dueOrder;
  }
  if (sort === 'recent') {
    const recentOrder = compareRecentTimestamps(a.lastWorkedAt, b.lastWorkedAt);
    if (recentOrder !== 0) return recentOrder;
  }
  const nameOrder = compareText(a.name, b.name);
  return nameOrder !== 0 ? nameOrder : compareText(a.id, b.id);
}
