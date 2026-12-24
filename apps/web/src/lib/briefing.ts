import { localDay, todayIso } from '@ops-dashboard/core';
import type { Capture, Domain, Project, Task } from '@ops-dashboard/core';
import { differenceInCalendarDays } from 'date-fns';
import { taskIsOverdue, taskNeedsAttentionBy } from './task-dates';
import { compareText } from './compare-text';

export interface StaleDomain {
  domainId: string;
  domainName: string;
  color: string;
  daysIdle: number;
  lastTouchedAt?: string;
  reason: 'never-touched' | 'stale';
}

export interface CaptureRoutingIssue {
  captureId: string;
  title: string;
  source: Capture['source'];
  reason: 'unprocessed' | 'missing-context' | 'missing-record';
  createdAt: string;
}

export interface BriefingSummary {
  todayTotal: number;
  doneToday: number;
  openToday: number;
  overdue: number;
  routingIssues: number;
  staleDomains: number;
}

function captureText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function findStaleDomains(input: {
  domains: Domain[];
  projects: Project[];
  tasks: Task[];
  now?: Date;
  staleAfterDays?: number;
}): StaleDomain[] {
  const now = input.now ?? new Date();
  const requestedStaleDays = input.staleAfterDays ?? 7;
  const staleAfterDays =
    Number.isFinite(requestedStaleDays) && requestedStaleDays >= 0
      ? Math.min(3650, Math.floor(requestedStaleDays))
      : 7;
  const nowMs = now.getTime();
  const deletedOrArchived = (d: Domain) => Boolean(d.deletedAt || d.archivedAt);
  const projectDomainById = new Map(
    input.projects
      .filter(
        (project) =>
          !project.deletedAt &&
          !project.archivedAt &&
          project.status !== 'archived' &&
          project.domainId,
      )
      .map((project) => [project.id, project.domainId!]),
  );

  return input.domains
    .filter((domain) => !deletedOrArchived(domain))
    .map((domain) => {
      const domainName =
        typeof domain.name === 'string' && domain.name.trim() ? domain.name : 'Untitled domain';
      const connectedProjectDates = input.projects
        .filter(
          (project) =>
            !project.deletedAt &&
            !project.archivedAt &&
            project.status !== 'archived' &&
            project.domainId === domain.id,
        )
        .flatMap((project) => [project.lastWorkedAt, project.updatedAt, project.createdAt])
        .filter(Boolean) as string[];
      const connectedTaskDates = input.tasks
        .filter(
          (task) =>
            !task.deletedAt &&
            task.status !== 'archived' &&
            (task.domainId ??
              (task.projectId ? projectDomainById.get(task.projectId) : undefined)) === domain.id,
        )
        .flatMap((task) => [task.completedAt, task.updatedAt, task.createdAt])
        .filter(Boolean) as string[];
      const candidates = [
        domain.updatedAt,
        domain.createdAt,
        ...connectedProjectDates,
        ...connectedTaskDates,
      ]
        .filter((value): value is string => typeof value === 'string' && Boolean(value))
        .filter((value) => {
          const timestamp = Date.parse(value);
          return Number.isFinite(timestamp) && timestamp <= nowMs;
        })
        .sort((a, b) => Date.parse(b) - Date.parse(a));
      const lastTouchedAt = candidates[0];
      if (!lastTouchedAt) {
        return {
          domainId: domain.id,
          domainName,
          color: domain.color,
          daysIdle: Number.POSITIVE_INFINITY,
          reason: 'never-touched' as const,
        };
      }

      const daysIdle = Math.max(0, differenceInCalendarDays(now, new Date(lastTouchedAt)));
      return {
        domainId: domain.id,
        domainName,
        color: domain.color,
        daysIdle,
        lastTouchedAt,
        reason: 'stale' as const,
      };
    })
    .filter((item) => item.daysIdle > staleAfterDays)
    .sort((a, b) => {
      if (a.daysIdle !== b.daysIdle) return b.daysIdle - a.daysIdle;
      const nameOrder = compareText(a.domainName, b.domainName);
      return nameOrder !== 0 ? nameOrder : compareText(a.domainId, b.domainId);
    });
}

/**
 * Idle badge text for a stale domain.
 *
 * `daysIdle` is `Number.POSITIVE_INFINITY` when no usable timestamp was found
 * for the domain, which is reachable: the candidate list drops timestamps that
 * do not parse and timestamps in the future, so a domain created on a device
 * with a fast clock has none of its own dates left, and a domain with no
 * projects or tasks yet has nothing else to fall back on. Rendering the number
 * directly printed "Infinityd" in the badge.
 */
export function staleDomainIdleLabel(daysIdle: number): string {
  return Number.isFinite(daysIdle) ? `${daysIdle}d` : 'never';
}

export function findCaptureRoutingIssues(
  captures: Capture[],
  tasks: Task[],
): CaptureRoutingIssue[] {
  const taskById = new Map(tasks.map((task) => [task.id, task]));

  return captures
    .filter((capture) => !capture.deletedAt && capture.status !== 'dismissed')
    .flatMap((capture): CaptureRoutingIssue[] => {
      const title =
        captureText(capture.aiSummary) || captureText(capture.raw) || 'Untitled capture';
      if (capture.status === 'pending' || !capture.routedTo) {
        return [
          {
            captureId: capture.id,
            title,
            source: capture.source,
            reason: 'unprocessed',
            createdAt: capture.createdAt,
          },
        ];
      }

      if (capture.routedTo.type !== 'task') return [];
      const task = taskById.get(capture.routedTo.id);
      if (!task || task.deletedAt) {
        return [
          {
            captureId: capture.id,
            title,
            source: capture.source,
            reason: 'missing-record',
            createdAt: capture.createdAt,
          },
        ];
      }
      // A finished task needs no domain any more. Without this check its capture
      // stayed in the routing queue, and lowered the readiness score, for good.
      if (task.status === 'done' || task.status === 'archived') return [];
      if (!task.domainId && !task.projectId) {
        return [
          {
            captureId: capture.id,
            title,
            source: capture.source,
            reason: 'missing-context',
            createdAt: capture.createdAt,
          },
        ];
      }
      return [];
    })
    .sort((a, b) => {
      const aTimestamp = typeof a.createdAt === 'string' ? Date.parse(a.createdAt) : Number.NaN;
      const bTimestamp = typeof b.createdAt === 'string' ? Date.parse(b.createdAt) : Number.NaN;
      const aValid = Number.isFinite(aTimestamp);
      const bValid = Number.isFinite(bTimestamp);
      if (aValid && bValid && aTimestamp !== bTimestamp) return bTimestamp - aTimestamp;
      if (aValid !== bValid) return aValid ? -1 : 1;
      return compareText(a.captureId, b.captureId);
    });
}

export function summarizeBriefing(input: {
  tasks: Task[];
  today?: string;
  routingIssues: number;
  staleDomains: number;
}): BriefingSummary {
  const today = input.today ?? todayIso();
  const live = input.tasks.filter((task) => !task.deletedAt && task.status !== 'archived');
  // The scheduled/due reading of a day is `taskNeedsAttentionBy`, and its
  // strictly-earlier counterpart is `taskIsOverdue`. Both had been open-coded
  // here, so the briefing kept its own copy of rules the rest of the app reads
  // from one place, and unlike them it accepted a `today` that is not a
  // calendar day at all. The briefing additionally counts a task whose only
  // dated field is a time block starting today.
  const openToday = live.filter(
    (task) =>
      task.status !== 'done' &&
      (taskNeedsAttentionBy(task, today) || localDay(task.startAt) === today),
  );
  const doneToday = live.filter(
    (task) => task.status === 'done' && localDay(task.completedAt) === today,
  ).length;
  const overdue = live.filter(
    (task) => task.status !== 'done' && taskIsOverdue(task, today),
  ).length;

  return {
    todayTotal: openToday.length + doneToday,
    doneToday,
    openToday: openToday.length,
    overdue,
    routingIssues: input.routingIssues,
    staleDomains: input.staleDomains,
  };
}
