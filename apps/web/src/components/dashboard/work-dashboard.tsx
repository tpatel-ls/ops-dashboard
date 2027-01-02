'use client';

import { format, isValid, parseISO } from 'date-fns';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus } from 'lucide-react';
import { useState } from 'react';
import { getDb, PERSONAL_COLOR } from '@ops-dashboard/core';
import type { Organization, Project, Task } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { useAppStore } from '@/lib/app-store';
import { buildWorkDashboard } from '@/lib/work-dashboard';
import { taskEarliestDay } from '@/lib/task-dates';
import { shortDayLabel } from '@/lib/calendar-label';
import { taskLane } from '@/lib/org-lanes';
import { useOrgStore } from '@/lib/org-store';
import { setTaskStatus } from '@/lib/tasks';
import { useToday } from '@/lib/use-today';
import { ViewShell } from '@/components/view-shell';
import { PRIORITY_LABELS } from '@/lib/priority-label';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';

export function WorkDashboard() {
  const ctx = useOrgStore((state) => state.ctx);
  const openEdit = useAppStore((state) => state.openEdit);
  const openWorkLogger = useAppStore((state) => state.openWorkLogger);
  // The query already depends on the day, but a render-time todayIso() only
  // changed when something else re-rendered, so the dashboard kept
  // yesterday's overdue and due-today lists on a page left open overnight.
  const today = useToday();
  const data = useLiveQuery(async () => {
    const db = getDb();
    const [tasks, projects, organizations] = await Promise.all([
      db.tasks.toArray(),
      db.projects.toArray(),
      db.organizations.toArray(),
    ]);
    return {
      projects,
      // Archived organizations too: they only name rows here, and a task in
      // one was labelled "Personal".
      organizations: organizations.filter((organization) => !organization.deletedAt),
      model: buildWorkDashboard(tasks, projects, ctx, today),
    };
  }, [ctx, today]);
  // A completed task leaves the agenda and takes the focused Complete button
  // with it, so hand focus on to the next task on the page, even when its
  // section (Overdue, say) is gone.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(data?.model);
  const removalFocus = { remember, forget };

  const contextLabel =
    ctx === 'all'
      ? 'All work'
      : ctx === 'personal'
        ? 'Personal'
        : (data?.organizations.find((organization) => organization.id === ctx)?.name ??
          'Workspace');

  return (
    <ViewShell
      eyebrow={contextLabel}
      title="Today"
      subtitle={format(new Date(), 'EEEE, MMMM d')}
      meta={
        data ? (
          <div className="bg-bg-sunken text-muted-foreground inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 text-xs tabular-nums">
            {/* aria-label on a plain div is ignored by most screen readers, so
                this read as "3 open 2 upcoming" with nothing saying what was
                counted. Name the counts in text instead. */}
            <span className="sr-only">{workCountsLabel(data.model.counts)}</span>
            <span aria-hidden>{data.model.counts.openTasks} open</span>
            {data.model.counts.overdue > 0 ? (
              <>
                <span aria-hidden>·</span>
                <span aria-hidden className="text-destructive">
                  {data.model.counts.overdue} overdue
                </span>
              </>
            ) : null}
            <span aria-hidden>·</span>
            <span aria-hidden>{data.model.counts.upcoming} upcoming</span>
          </div>
        ) : null
      }
      compactHeader
      fullWidth
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        className="mx-auto flex w-full max-w-4xl flex-col gap-4"
      >
        {!data ? (
          <AgendaSkeleton />
        ) : (
          <>
            {data.model.overdue.length > 0 ? (
              <AgendaSection
                title="Overdue"
                description="Needs a new date or a quick finish."
                tasks={data.model.overdue}
                total={data.model.counts.overdue}
                projects={data.projects}
                organizations={data.organizations}
                today={today}
                showOrganization={ctx === 'all'}
                onOpen={openEdit}
                removalFocus={removalFocus}
                tone="danger"
              />
            ) : null}

            <AgendaSection
              title="Today"
              description="Your focus for today."
              tasks={data.model.today}
              total={data.model.counts.today}
              projects={data.projects}
              organizations={data.organizations}
              today={today}
              showOrganization={ctx === 'all'}
              onOpen={openEdit}
              removalFocus={removalFocus}
              emptyAction={() => openWorkLogger('task')}
            />

            {data.model.upcoming.length > 0 ? (
              <AgendaSection
                title="Upcoming"
                description="Next scheduled work."
                tasks={data.model.upcoming}
                total={data.model.counts.upcoming}
                projects={data.projects}
                organizations={data.organizations}
                today={today}
                showOrganization={ctx === 'all'}
                onOpen={openEdit}
                removalFocus={removalFocus}
              />
            ) : null}
          </>
        )}
      </div>
    </ViewShell>
  );
}

export function AgendaSection({
  title,
  description,
  tasks,
  total,
  projects,
  organizations,
  today,
  showOrganization,
  onOpen,
  emptyAction,
  removalFocus,
  tone = 'default',
}: {
  title: string;
  description: string;
  tasks: Task[];
  /** Matching tasks before `tasks` was cut down for display. */
  total: number;
  projects: Project[];
  organizations: Organization[];
  today: string;
  showOrganization: boolean;
  onOpen: (id: string) => void;
  emptyAction?: () => void;
  removalFocus?: RemovalFocus;
  tone?: 'default' | 'danger';
}) {
  return (
    <section className="surface overflow-hidden" aria-labelledby={`agenda-${title.toLowerCase()}`}>
      <header className="hairline flex items-center gap-2 border-b px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2
            id={`agenda-${title.toLowerCase()}`}
            className={cn('text-sm font-semibold', tone === 'danger' && 'text-destructive')}
          >
            {title}
          </h2>
          <p className="text-subtle-foreground mt-0.5 truncate text-[11px]">{description}</p>
        </div>
        <span className="bg-bg-sunken text-muted-foreground rounded-full px-2 py-0.5 text-xs tabular-nums">
          {total}
        </span>
      </header>

      {tasks.length > 0 ? (
        <ul className="divide-border/70 divide-y">
          {tasks.map((task) => {
            const project = projects.find((candidate) => candidate.id === task.projectId);
            // The workspace filter reads an older task's organization from its
            // project. Reading only the task's own field here labelled such a
            // task "Personal", though it was listed under its organization.
            const laneId = taskLane(task, { get: () => project });
            return (
              <AgendaTaskRow
                key={task.id}
                task={task}
                project={project}
                organization={organizations.find((organization) => organization.id === laneId)}
                today={today}
                showOrganization={showOrganization}
                onOpen={() => onOpen(task.id)}
                removalFocus={removalFocus}
              />
            );
          })}
          {total > tasks.length ? (
            <li className="text-muted-foreground px-4 py-2.5 text-xs">
              And {total - tasks.length} more.
            </li>
          ) : null}
        </ul>
      ) : (
        <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-5 text-center">
          <span className="bg-success/10 text-success flex size-10 items-center justify-center rounded-full">
            <Check className="size-5" aria-hidden />
          </span>
          <div>
            <p className="text-sm font-medium">Nothing due today.</p>
            <p className="text-muted-foreground mt-1 text-xs">
              Add the next thing you want to finish.
            </p>
          </div>
          {emptyAction ? (
            <button
              type="button"
              onClick={emptyAction}
              className="bg-primary text-primary-foreground inline-flex min-h-11 items-center gap-1.5 rounded-lg px-4 text-sm font-semibold"
            >
              <Plus className="size-4" aria-hidden />
              Add task
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}

function AgendaTaskRow({
  task,
  project,
  organization,
  today,
  showOrganization,
  onOpen,
  removalFocus,
}: {
  task: Task;
  project?: Project;
  organization?: Organization;
  today: string;
  showOrganization: boolean;
  onOpen: () => void;
  removalFocus?: RemovalFocus;
}) {
  const date = taskEarliestDay(task);
  const parsedDate = date ? parseISO(date) : null;
  const dateLabel =
    date === today
      ? 'Today'
      : date && parsedDate && isValid(parsedDate)
        ? shortDayLabel(date, today)
        : date;
  const overdue = Boolean(date && date < today);

  // The check used to fire setTaskStatus and forget it, so a rejected write
  // was an unhandled rejection and the row simply stayed as it was.
  const [error, setError] = useState<string | null>(null);

  async function complete(trigger: HTMLElement) {
    setError(null);
    removalFocus?.remember(trigger);
    try {
      await setTaskStatus(task.id, 'done');
    } catch (err) {
      removalFocus?.forget();
      setError(saveErrorMessage('Could not complete this task.', err));
    }
  }

  return (
    <li className="group hover:bg-accent/35 flex min-w-0 flex-wrap items-start gap-2 px-3 py-2.5 transition-colors sm:px-4">
      <button
        type="button"
        onClick={(event) => void complete(event.currentTarget)}
        data-removal-focus
        aria-label={`Complete ${task.title}`}
        className="text-muted-foreground hover:bg-success/10 hover:text-success relative inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors sm:size-10"
      >
        <span className="size-[18px] rounded-full border border-current" aria-hidden />
        <Check
          className="absolute size-3 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
          aria-hidden
        />
      </button>

      <button type="button" onClick={onOpen} className="min-w-0 flex-1 py-1 text-left">
        <span className="line-clamp-2 text-sm leading-5 font-medium">{task.title}</span>
        <span className="text-subtle-foreground mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
          {dateLabel ? (
            <span className={cn('font-medium', overdue && 'text-destructive')}>
              {overdue ? `Overdue ${dateLabel}` : dateLabel}
            </span>
          ) : null}
          {project ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ background: project.color }}
                aria-hidden
              />
              <span className="max-w-44 truncate">{project.name}</span>
            </span>
          ) : null}
          {showOrganization ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ background: organization?.color ?? PERSONAL_COLOR }}
                aria-hidden
              />
              <span className="max-w-36 truncate">{organization?.name ?? 'Personal'}</span>
            </span>
          ) : null}
        </span>
      </button>

      {task.priority >= 2 ? (
        <span
          className={cn(
            'mt-3 size-2 shrink-0 rounded-full',
            task.priority === 3 ? 'bg-destructive' : 'bg-warning',
          )}
          title={`${PRIORITY_LABELS[task.priority]} priority`}
          // A name on a plain span is ignored, so without a role the dot's
          // priority reached screen readers only as color.
          role="img"
          aria-label={`${PRIORITY_LABELS[task.priority]} priority`}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive basis-full text-xs">
          {error}
        </p>
      ) : null}
    </li>
  );
}

/** What the open, overdue, and upcoming counts in the header pill mean. */
export function workCountsLabel(counts: {
  openTasks: number;
  overdue: number;
  upcoming: number;
}): string {
  const open = `${counts.openTasks} open ${counts.openTasks === 1 ? 'task' : 'tasks'}`;
  return `${open}, ${counts.overdue} overdue, ${counts.upcoming} upcoming`;
}

function AgendaSkeleton() {
  return (
    <div className="surface h-72 animate-pulse p-4" role="status" aria-busy="true">
      <span className="sr-only">Loading Today</span>
      <div className="bg-bg-sunken h-4 w-24 rounded" aria-hidden />
      <div className="mt-5 space-y-3">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="bg-bg-sunken h-12 rounded" aria-hidden />
        ))}
      </div>
    </div>
  );
}
