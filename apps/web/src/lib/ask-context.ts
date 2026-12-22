import type { Domain, Organization, Project, Task } from '@ops-dashboard/core';
import { localDay } from '@ops-dashboard/core';
import { safeTaskTags } from './task-query';

/**
 * The most characters `/api/chat` reads from a question. The field stops at
 * this length so a long question is not cut off without the user knowing.
 * `maxLength` counts UTF-16 units, and a string never has fewer UTF-16 units
 * than characters, so nothing the field accepts is past the route's limit.
 */
export const MAX_CHAT_QUESTION_LENGTH = 4_000;

const MAX_CONTEXT = 50_000;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]+/g;

function contextText(value: unknown, maxLength?: number): string {
  if (typeof value !== 'string') return '';
  const normalized = value.replace(CONTROL_CHARACTERS, ' ').replace(/\s+/g, ' ').trim();
  return maxLength === undefined ? normalized : Array.from(normalized).slice(0, maxLength).join('');
}

/** A stored instant as the user's local day and 24-hour time. */
function localDateTime(value: string | undefined): string | undefined {
  const day = localDay(value);
  // A date-only value has no time, and Date would read it as UTC midnight.
  if (!day || day === value) return day;
  const at = new Date(value!);
  const clock = [at.getHours(), at.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
  return `${day} ${clock}`;
}

function weekdayName(day: string): string {
  return new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date(`${day}T12:00:00`));
}

export function buildWorkContext({
  tasks,
  projects,
  domains,
  organizations,
  today,
}: {
  tasks: Task[];
  projects: Project[];
  domains: Domain[];
  organizations: Organization[];
  /** The user's local calendar day, YYYY-MM-DD. */
  today: string;
}): string {
  // Tasks carry absolute days and the model has no clock, so without this it
  // could only guess what "overdue" or "this week" means.
  const lines: string[] = [`TODAY: ${today} (${weekdayName(today)})`, ''];

  const activeOrganizations = organizations.filter(
    (organization) => !organization.deletedAt && !organization.archivedAt,
  );
  const activeDomains = domains.filter((domain) => !domain.deletedAt && !domain.archivedAt);
  const activeProjects = projects.filter(
    (project) =>
      !project.deletedAt &&
      !project.archivedAt &&
      (project.status === 'active' || project.status === 'paused'),
  );
  // An open task can outlive its project, so names and lanes resolve through
  // finished projects too. Only the PROJECTS section is limited to current ones.
  const projectMap = new Map(
    projects.filter((project) => !project.deletedAt).map((project) => [project.id, project]),
  );
  const domainMap = new Map(activeDomains.map((domain) => [domain.id, domain]));
  const organizationMap = new Map(
    activeOrganizations.map((organization) => [organization.id, organization]),
  );

  if (activeOrganizations.length > 0) {
    lines.push('=== ORGANIZATIONS ===');
    for (const organization of activeOrganizations) {
      lines.push(`- ${contextText(organization.name)}`);
    }
    lines.push('');
  }

  if (activeProjects.length > 0) {
    lines.push('=== PROJECTS ===');
    for (const project of activeProjects) {
      const organization = project.orgId ? organizationMap.get(project.orgId) : undefined;
      const domain = project.domainId ? domainMap.get(project.domainId) : undefined;
      const kind = contextText(project.kind) || 'unknown';
      const status = contextText(project.status) || 'unknown';
      const parts = [`[${kind}/${status}]`, contextText(project.name)];
      if (organization) parts.push(`organization:${contextText(organization.name)}`);
      if (domain) parts.push(`domain:${contextText(domain.name)}`);
      // Read through localDay like the task dates below: the synced value can be
      // a timestamp, or unvalidated text that would otherwise skip contextText.
      const projectDueDay = localDay(project.dueDate);
      if (projectDueDay) parts.push(`due:${projectDueDay}`);
      if (project.description) parts.push(`description:${contextText(project.description, 120)}`);
      lines.push(`- ${parts.join(' | ')}`);
    }
    lines.push('');
  }

  const openTasks = tasks.filter(
    (task) => !task.deletedAt && task.status !== 'done' && task.status !== 'archived',
  );
  if (openTasks.length > 0) {
    lines.push('=== OPEN TASKS ===');
    for (const task of openTasks) {
      const project = task.projectId ? projectMap.get(task.projectId) : undefined;
      const organization = task.orgId
        ? organizationMap.get(task.orgId)
        : project?.orgId
          ? organizationMap.get(project.orgId)
          : undefined;
      const domain = task.domainId
        ? domainMap.get(task.domainId)
        : project?.domainId
          ? domainMap.get(project.domainId)
          : undefined;
      const status = contextText(task.status).toUpperCase() || 'UNKNOWN';
      const parts = [`[${status}]`, contextText(task.title)];
      const dueDay = localDay(task.dueAt);
      const scheduledDay = localDay(task.scheduledFor);
      if (dueDay) parts.push(`due:${dueDay}`);
      if (scheduledDay) parts.push(`scheduled:${scheduledDay}`);
      const start = localDateTime(task.startAt);
      const end = localDateTime(task.endAt);
      if (start) parts.push(`starts:${start}`);
      if (end) parts.push(`ends:${end}`);
      if (task.priority > 0) parts.push(`priority:${task.priority}`);
      if (organization) parts.push(`organization:${contextText(organization.name)}`);
      if (project) parts.push(`project:${contextText(project.name)}`);
      if (domain) parts.push(`domain:${contextText(domain.name)}`);
      const tags = safeTaskTags(task.tags);
      if (tags.length > 0) parts.push(`tags:${tags.map((tag) => contextText(tag)).join(',')}`);
      lines.push(`- ${parts.join(' | ')}`);
    }
  }

  const context = lines.join('\n');
  // Bound by characters, the way `contextText` above already does. A raw
  // UTF-16 slice cuts an astral character in half and leaves a lone surrogate,
  // which is not valid UTF-8: the context is JSON-encoded straight into the
  // model request, so the prompt ended in a replacement character.
  const characters = Array.from(context);
  return characters.length > MAX_CONTEXT ? characters.slice(0, MAX_CONTEXT).join('') : context;
}
