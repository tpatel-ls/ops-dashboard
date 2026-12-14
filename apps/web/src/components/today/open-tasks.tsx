'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { Check, ChevronDown, ChevronRight, Star } from 'lucide-react';
import { useState } from 'react';
import { getDb } from '@ops-dashboard/core';
import { useToday } from '@/lib/use-today';
import { weekdayChipLabel } from '@/lib/calendar-label';
import type { Priority, Task } from '@ops-dashboard/core';
import { setTaskStatus, updateTask } from '@/lib/tasks';
import { useAppStore } from '@/lib/app-store';
import { cn } from '@ops-dashboard/ui';
import {
  compareTasksByCommitment,
  summarizeOpenTasks,
  taskCommitmentDay,
  taskIsOverdue,
} from '@/lib/task-dates';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus } from '@/lib/use-removal-focus';
import { LoadingStatus } from '@/components/loading-status';

const PRIORITY_COLOR: Record<Priority, string> = {
  0: 'transparent',
  1: 'var(--color-priority-low)',
  2: 'var(--color-priority-med)',
  3: 'var(--color-priority-urgent)',
};

const PRIORITY_LABEL: Record<Priority, string> = {
  0: '',
  1: 'P1',
  2: 'P2',
  3: 'P3',
};

export function OpenTasks() {
  const [collapsed, setCollapsed] = useState(false);
  const today = useToday();

  const { tasks, projects, domains } = useLiveQuery(async () => {
    const db = getDb();
    const [allTasks, allProjects, allDomains] = await Promise.all([
      db.tasks.toArray(),
      db.projects.toArray(),
      db.domains.toArray(),
    ]);
    const tasks = allTasks
      .filter((t) => !t.deletedAt && t.status !== 'done' && t.status !== 'archived')
      .sort(compareTasksByCommitment);
    return {
      tasks,
      projects: Object.fromEntries(allProjects.filter((p) => !p.deletedAt).map((p) => [p.id, p])),
      domains: Object.fromEntries(allDomains.filter((d) => !d.deletedAt).map((d) => [d.id, d])),
    };
  }) ?? { tasks: undefined, projects: {}, domains: {} };

  const openEdit = useAppStore((s) => s.openEdit);
  // Complete and the star were fired and forgotten, so a rejected write was
  // an unhandled rejection and the row simply stayed as it was.
  const [error, setError] = useState<string | null>(null);

  async function run(write: () => Promise<unknown>, failure: string) {
    setError(null);
    try {
      await write();
    } catch (err) {
      setError(saveErrorMessage(failure, err));
    }
  }
  const summary = tasks === undefined ? null : summarizeOpenTasks(tasks, today);

  // A completed task leaves this list and takes the focused Complete button
  // with it, so hand focus on to the next task.
  const { containerRef, remember, forget } = useRemovalFocus<HTMLElement>(tasks);

  async function complete(task: Task, trigger: HTMLElement) {
    remember(trigger);
    await run(
      () =>
        setTaskStatus(task.id, 'done').catch((err: unknown) => {
          forget();
          throw err;
        }),
      `Could not complete "${task.title}".`,
    );
  }

  return (
    <section ref={containerRef} tabIndex={-1}>
      <h2 className="mb-2.5">
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          className="hover:bg-accent/55 flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left transition-colors"
        >
          <span className="text-subtle-foreground font-mono text-[10px] tracking-[0.18em] uppercase">
            Open Tasks
          </span>
          {tasks !== undefined && (
            <span className="text-muted-foreground font-mono text-[10px] tabular-nums">
              ({tasks.length})
            </span>
          )}
          <span className="text-subtle-foreground ml-auto">
            {collapsed ? (
              <ChevronRight className="size-3.5" aria-hidden />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden />
            )}
          </span>
        </button>
      </h2>

      {error ? (
        <p role="alert" className="text-destructive mb-2 text-xs">
          {error}
        </p>
      ) : null}

      {!collapsed && (
        <>
          {tasks === undefined ? (
            <LoadingStatus label="Loading open tasks">
              <ul className="flex flex-col gap-1.5">
                {Array.from({ length: 4 }).map((_, i) => (
                  <li
                    key={i}
                    className="surface-flat h-12 animate-pulse"
                    style={{ animationDelay: `${i * 80}ms` }}
                  />
                ))}
              </ul>
            </LoadingStatus>
          ) : tasks.length === 0 ? (
            <div className="os-panel flex min-h-[118px] flex-col items-center justify-center gap-2 rounded-lg p-6 text-center">
              <span className="text-subtle-foreground relative font-mono text-[10px] tracking-[0.22em] uppercase">
                open tasks
              </span>
              <h3 className="text-base font-semibold tracking-tight">A clean slate.</h3>
              <p className="text-muted-foreground max-w-sm text-sm leading-6">
                All caught up! Use the quick-add bar to capture what&apos;s next.
              </p>
            </div>
          ) : (
            <>
              {summary ? (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <SummaryChip label="overdue" value={summary.overdue} tone="danger" />
                  <SummaryChip label="today" value={summary.today} tone="primary" />
                  <SummaryChip label="high" value={summary.high} tone="warn" />
                </div>
              ) : null}
              <ul className="flex flex-col gap-1.5">
                {tasks.map((task) => {
                  const priorityColor = PRIORITY_COLOR[task.priority];
                  const project = task.projectId ? projects[task.projectId] : null;
                  const domain = task.domainId
                    ? domains[task.domainId]
                    : project?.domainId
                      ? domains[project.domainId]
                      : null;
                  const commitmentDay = taskCommitmentDay(task);
                  const isOverdue = taskIsOverdue(task, today);

                  return (
                    <li
                      key={task.id}
                      className={cn(
                        'surface-flat group relative flex items-center gap-2 px-3 py-2 transition-all sm:gap-3 sm:px-4',
                        'hover:border-border-strong hover:shadow-[0_4px_18px_-12px_rgba(0,0,0,0.45)]',
                      )}
                    >
                      {/* priority accent */}
                      <span
                        aria-hidden
                        className="absolute inset-y-2 left-0 w-[3px] rounded-r-full"
                        style={{
                          background: priorityColor,
                          opacity: task.priority === 0 ? 0 : 1,
                        }}
                      />

                      {/* check */}
                      <button
                        type="button"
                        onClick={(event) => void complete(task, event.currentTarget)}
                        data-removal-focus
                        className="border-border-strong hover:border-primary hover:bg-primary/10 hover:text-primary inline-flex size-9 shrink-0 items-center justify-center rounded-full border text-transparent transition-all"
                        aria-label={`Complete ${task.title}`}
                      >
                        <Check className="size-3" strokeWidth={3} aria-hidden />
                      </button>

                      {/* title + meta */}
                      <button
                        type="button"
                        onClick={() => openEdit(task.id)}
                        className="min-w-0 flex-1 py-1 text-left"
                      >
                        <div className="flex items-baseline gap-2">
                          <span className="truncate text-[13px] leading-5">{task.title}</span>
                          {task.priority > 0 && (
                            // role="img" makes the name count: on a plain span
                            // aria-label is ignored and the chip read as "P2".
                            <span
                              role="img"
                              className="rounded border px-1 py-0.5 font-mono text-[9px] leading-none font-semibold"
                              style={{ borderColor: priorityColor, color: priorityColor }}
                              aria-label={`Priority ${task.priority}`}
                            >
                              {PRIORITY_LABEL[task.priority]}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {/* due/scheduled chip */}
                          {commitmentDay && (
                            <span
                              className={cn(
                                'font-mono text-[10px]',
                                isOverdue ? 'text-destructive' : 'text-subtle-foreground',
                              )}
                            >
                              {weekdayChipLabel(commitmentDay, today)}
                            </span>
                          )}
                          {/* project / domain chip */}
                          {(project || domain) && (
                            <span className="bg-bg-sunken text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[10px]">
                              {project?.color && (
                                <span
                                  className="inline-block size-1.5 rounded-full"
                                  style={{ background: project.color }}
                                  aria-hidden
                                />
                              )}
                              {project?.name ?? domain?.name}
                            </span>
                          )}
                        </div>
                      </button>

                      {/* star to promote, or unstar if already in the daily mission */}
                      <button
                        type="button"
                        onClick={() =>
                          void run(
                            () => updateTask(task.id, { starred: !task.starred }),
                            task.starred
                              ? `Could not remove "${task.title}" from the daily mission.`
                              : `Could not add "${task.title}" to the daily mission.`,
                          )
                        }
                        className={cn(
                          'inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-all',
                          task.starred
                            ? 'text-primary opacity-80 hover:opacity-100'
                            : 'text-muted-foreground hover:text-primary opacity-70 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100',
                        )}
                        aria-label={
                          task.starred
                            ? `Remove ${task.title} from daily mission`
                            : `Add ${task.title} to daily mission`
                        }
                      >
                        <Star
                          className="size-4"
                          fill={task.starred ? 'currentColor' : 'none'}
                          aria-hidden
                        />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

function SummaryChip({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'danger' | 'primary' | 'warn';
}) {
  return (
    <span
      className={cn(
        'bg-card text-muted-foreground inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] tracking-[0.1em] uppercase',
        value > 0 &&
          tone === 'danger' &&
          'border-destructive/35 bg-destructive/10 text-destructive',
        value > 0 && tone === 'primary' && 'border-primary/35 bg-primary/10 text-primary',
        value > 0 && tone === 'warn' && 'border-warning/40 bg-warning/10 text-warning',
      )}
    >
      <span className="tabular-nums">{value}</span>
      {label}
    </span>
  );
}
