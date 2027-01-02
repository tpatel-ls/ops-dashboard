'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowUpDown,
  CalendarClock,
  Check,
  Circle,
  CircleAlert,
  ListFilter,
  Search,
  X,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { getDb, matchesOrgContext, PERSONAL_COLOR } from '@ops-dashboard/core';
import type { Task } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { useAppStore } from '@/lib/app-store';
import { taskDueOrScheduledDay } from '@/lib/task-dates';
import { useHotkeys } from '@/lib/hotkeys';
import { compareOrganizations, taskLane } from '@/lib/org-lanes';
import { useOrgStore } from '@/lib/org-store';
import { compareProjects, isActiveProject } from '@/lib/project-query';
import {
  compareCompletedTasks,
  compareTasksBy,
  matchesTaskSearch,
  type TaskSort,
} from '@/lib/task-query';
import { setTaskStatus } from '@/lib/tasks';
import { useToday } from '@/lib/use-today';
import { taskDateLabel, taskResultSummary } from '@/lib/task-presentation';
import { LoadingStatus } from '@/components/loading-status';
import { PRIORITY_LABELS } from '@/lib/priority-label';
import { saveErrorMessage } from '@/lib/save-error';
import { useRemovalFocus, type RemovalFocus } from '@/lib/use-removal-focus';

type StatusFilter = 'open' | 'done';

const STATUS_TABS: Array<{ id: StatusFilter; label: string }> = [
  { id: 'open', label: 'Open' },
  { id: 'done', label: 'Done' },
];

interface TaskRowProps {
  task: Task;
  /** The current local day, from the parent's `useToday()`. */
  today: string;
  projectName?: string;
  projectColor?: string;
  organizationName?: string;
  organizationColor?: string;
  removalFocus?: RemovalFocus;
}

function TaskRow({
  task,
  today,
  projectName,
  projectColor,
  organizationName,
  organizationColor,
  removalFocus,
}: TaskRowProps) {
  const done = task.status === 'done';
  const openEdit = useAppStore((state) => state.openEdit);
  const dateValue = taskDueOrScheduledDay(task);
  const overdue = Boolean(!done && dateValue && dateValue < today);
  const dueToday = Boolean(!done && dateValue === today);
  const dateLabel = dateValue ? taskDateLabel(dateValue, today, done) : null;
  const dueChipClass = useMemo(() => {
    if (done) return 'text-muted-foreground';
    if (overdue) return 'font-medium text-destructive';
    if (dueToday) return 'font-medium text-warning';
    return 'text-muted-foreground';
  }, [done, dueToday, overdue]);

  // The toggle used to fire setTaskStatus and forget it, so a rejected write
  // was an unhandled rejection and the row simply stayed as it was.
  const [error, setError] = useState<string | null>(null);

  async function handleToggle(trigger: HTMLElement) {
    setError(null);
    // Completing (or restoring) moves the task to the other status filter, so
    // it leaves this list and takes the focused button with it.
    removalFocus?.remember(trigger);
    try {
      await setTaskStatus(task.id, done ? 'todo' : 'done');
    } catch (err) {
      removalFocus?.forget();
      setError(
        saveErrorMessage(
          done ? 'Could not restore this task.' : 'Could not complete this task.',
          err,
        ),
      );
    }
  }

  return (
    <li
      className={cn(
        'group surface-flat hover:border-border-strong hover:bg-accent/20 flex flex-wrap items-start gap-2 px-3 py-2.5 transition-colors sm:px-4',
        done && 'opacity-60',
      )}
    >
      <button
        type="button"
        onClick={(event) => void handleToggle(event.currentTarget)}
        data-removal-focus
        className={cn(
          'relative -ml-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors sm:size-10',
          done ? 'text-primary' : 'text-muted-foreground hover:bg-primary/10 hover:text-primary',
        )}
        aria-label={done ? `Restore ${task.title}` : `Complete ${task.title}`}
      >
        <span
          className={cn(
            'inline-flex size-[18px] items-center justify-center rounded-full border',
            done ? 'border-primary bg-primary text-primary-foreground' : 'border-current',
          )}
          aria-hidden
        >
          {done ? <Check className="size-3" strokeWidth={3} /> : null}
        </span>
      </button>

      <button
        type="button"
        onClick={() => openEdit(task.id)}
        aria-label={`Open ${task.title}`}
        className="min-w-0 flex-1 py-1 text-left"
      >
        <div className="flex min-w-0 items-start gap-2">
          <span
            className={cn(
              'line-clamp-2 min-w-0 flex-1 text-sm leading-5',
              done && 'text-muted-foreground decoration-muted-foreground/50 line-through',
            )}
          >
            {task.title}
          </span>
          {task.priority >= 2 ? (
            <span
              className={cn(
                'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium',
                task.priority === 3
                  ? 'bg-destructive/12 text-destructive'
                  : 'bg-warning/12 text-warning',
              )}
            >
              {PRIORITY_LABELS[task.priority]}
            </span>
          ) : null}
        </div>

        <div className="text-subtle-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
          {dateLabel ? (
            <span className={cn('inline-flex items-center gap-1', dueChipClass)}>
              {overdue ? (
                <CircleAlert className="size-3" aria-hidden />
              ) : (
                <CalendarClock className="size-3" aria-hidden />
              )}
              {dateLabel}
            </span>
          ) : null}
          {projectName ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ background: projectColor }}
                aria-hidden
              />
              <span className="max-w-44 truncate">{projectName}</span>
            </span>
          ) : null}
          {organizationName ? (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span
                className="size-1.5 shrink-0 rounded-full"
                style={{ background: organizationColor ?? PERSONAL_COLOR }}
                aria-hidden
              />
              <span className="max-w-36 truncate">{organizationName}</span>
            </span>
          ) : null}
        </div>
      </button>
      {done ? (
        <span
          aria-hidden
          className="text-primary self-center text-[11px] font-medium opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
        >
          Restore
        </span>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive basis-full text-xs">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function EmptyState({
  statusFilter,
  filtered,
  onAdd,
  onViewOpen,
  onClearFilters,
}: {
  statusFilter: StatusFilter;
  filtered: boolean;
  onAdd: () => void;
  onViewOpen: () => void;
  onClearFilters: () => void;
}) {
  // With a search or filter on, an empty list says nothing about the tasks
  // themselves, yet it read "No open tasks." and offered to add one.
  if (filtered) {
    return (
      <div className="surface flex min-h-48 flex-col items-center justify-center gap-2 p-6 text-center">
        <span className="bg-bg-sunken text-muted-foreground flex size-10 items-center justify-center rounded-full">
          <Search className="size-5" aria-hidden />
        </span>
        <h2 className="text-base font-semibold">No matching tasks.</h2>
        <p className="text-muted-foreground max-w-md text-sm">
          No {statusFilter === 'done' ? 'completed' : 'open'} task matches your search and filters.
        </p>
        <button
          type="button"
          onClick={onClearFilters}
          className="bg-primary text-primary-foreground mt-2 inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold"
        >
          Clear filters
        </button>
      </div>
    );
  }
  const done = statusFilter === 'done';
  return (
    <div className="surface flex min-h-48 flex-col items-center justify-center gap-2 p-6 text-center">
      <span className="bg-bg-sunken text-muted-foreground flex size-10 items-center justify-center rounded-full">
        {done ? (
          <Check className="size-5" aria-hidden />
        ) : (
          <Circle className="size-5" aria-hidden />
        )}
      </span>
      <h2 className="text-base font-semibold">
        {done ? 'No completed tasks yet.' : 'No open tasks.'}
      </h2>
      <p className="text-muted-foreground max-w-md text-sm">
        {done
          ? 'Completed tasks will appear here.'
          : 'Use Add below on mobile, or the task bar above on desktop.'}
      </p>
      <button
        type="button"
        onClick={done ? onViewOpen : onAdd}
        className="bg-primary text-primary-foreground mt-2 inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-semibold"
      >
        {done ? 'View open tasks' : 'Add task'}
      </button>
    </div>
  );
}

function SkeletonRows() {
  return (
    <ul className="flex flex-col gap-2">
      {Array.from({ length: 5 }).map((_, index) => (
        <li
          key={index}
          aria-hidden
          className="surface-flat h-16 animate-pulse"
          style={{ animationDelay: `${index * 60}ms` }}
        />
      ))}
    </ul>
  );
}

export function TasksView() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('open');
  const [projectFilter, setProjectFilter] = useState('');
  const [domainFilter, setDomainFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sort, setSort] = useState<TaskSort>('default');
  const searchRef = useRef<HTMLInputElement>(null);
  const today = useToday();
  const ctx = useOrgStore((state) => state.ctx);
  const openWorkLogger = useAppStore((state) => state.openWorkLogger);
  useHotkeys([{ combo: '/', handler: () => searchRef.current?.focus() }]);

  const data = useLiveQuery(async () => {
    const db = getDb();
    const [allTasks, allProjects, allDomains, allOrganizations] = await Promise.all([
      db.tasks.toArray(),
      db.projects.toArray(),
      db.domains.toArray(),
      db.organizations.toArray(),
    ]);
    const activeProjects = allProjects.filter(isActiveProject);
    // Lanes, project names, and project domains resolve through every project
    // that still exists, not just the active ones the filter picker offers.
    // Mapping only active projects put a task whose org comes from a finished
    // or archived project in the Personal lane here, while the kanban board,
    // work dashboard, and org switcher all kept it in its org.
    const liveProjects = allProjects.filter((project) => !project.deletedAt);
    const activeDomains = allDomains
      .filter((domain) => !domain.deletedAt)
      .sort(compareOrganizations);
    // Archived organizations too: their tasks stay in this list, and with no
    // entry here they were labelled "Personal".
    const liveOrganizations = allOrganizations.filter((organization) => !organization.deletedAt);
    return {
      allTasks,
      activeProjects,
      activeDomains,
      projectMap: new Map(liveProjects.map((project) => [project.id, project])),
      organizationMap: new Map(
        liveOrganizations.map((organization) => [organization.id, organization]),
      ),
    };
  });

  const visibleProjectFilter =
    projectFilter &&
    data?.activeProjects.some(
      (project) => project.id === projectFilter && matchesOrgContext(project.orgId, ctx),
    )
      ? projectFilter
      : '';
  // Resolve the domain filter the same way. A domain deleted on another device
  // left its id selected: the picker fell back to "All domains" and no chip
  // showed, yet the list stayed filtered to the deleted domain.
  const visibleDomainFilter =
    domainFilter && data?.activeDomains.some((domain) => domain.id === domainFilter)
      ? domainFilter
      : '';

  const filteredTasks = useMemo(() => {
    if (!data) return null;
    const { allTasks, projectMap, organizationMap } = data;
    let tasks = allTasks.filter((task) => !task.deletedAt && task.status !== 'archived');

    tasks = tasks.filter((task) => matchesOrgContext(taskLane(task, projectMap), ctx));
    tasks = tasks.filter((task) =>
      statusFilter === 'open' ? task.status !== 'done' : task.status === 'done',
    );

    if (visibleProjectFilter) {
      tasks = tasks.filter((task) => task.projectId === visibleProjectFilter);
    }
    if (visibleDomainFilter) {
      tasks = tasks.filter((task) => {
        if (task.domainId === visibleDomainFilter) return true;
        return Boolean(
          task.projectId && projectMap.get(task.projectId)?.domainId === visibleDomainFilter,
        );
      });
    }
    if (searchQuery.trim()) {
      tasks = tasks.filter((task) =>
        matchesTaskSearch(
          task,
          searchQuery,
          task.projectId ? projectMap.get(task.projectId)?.name : undefined,
        ),
      );
    }

    return (
      tasks
        // By planned day, the Done list opened on its oldest work and a task just
        // ticked off by mistake was at the far end of it.
        .sort((a, b) =>
          statusFilter === 'done' && sort === 'default'
            ? compareCompletedTasks(a, b)
            : compareTasksBy(sort, a, b),
        )
        .map((task) => {
          const project = task.projectId ? projectMap.get(task.projectId) : undefined;
          const laneId = taskLane(task, projectMap);
          return {
            task,
            project,
            organization: laneId ? organizationMap.get(laneId) : undefined,
          };
        })
    );
  }, [ctx, data, searchQuery, sort, statusFilter, visibleDomainFilter, visibleProjectFilter]);
  const { containerRef, remember, forget } = useRemovalFocus<HTMLDivElement>(filteredTasks);

  const activeFilterCount =
    Number(Boolean(visibleProjectFilter)) +
    Number(Boolean(visibleDomainFilter)) +
    Number(Boolean(searchQuery.trim()));
  const hasActiveFilters = activeFilterCount > 0;
  function clearFilters() {
    setProjectFilter('');
    setDomainFilter('');
    setSearchQuery('');
  }
  const activeProjectName = data?.activeProjects.find(
    (project) => project.id === visibleProjectFilter,
  )?.name;
  const activeDomainName = data?.activeDomains.find(
    (domain) => domain.id === visibleDomainFilter,
  )?.name;
  const count = filteredTasks?.length ?? 0;
  const overdueCount =
    filteredTasks?.filter(({ task }) => {
      const taskDate = taskDueOrScheduledDay(task);
      return task.status !== 'done' && Boolean(taskDate && taskDate < today);
    }).length ?? 0;

  return (
    <div className="flex flex-col gap-4">
      <section aria-label="Task controls" className="surface flex flex-col gap-2.5 p-2.5 sm:p-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="bg-input focus-within:border-ring flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 sm:max-w-lg">
            <label htmlFor="task-search" className="sr-only">
              Search tasks
            </label>
            <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <input
              ref={searchRef}
              id="task-search"
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search tasks"
              className="placeholder:text-subtle-foreground min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
            {!searchQuery ? (
              <kbd className="bg-bg-sunken text-subtle-foreground hidden rounded border px-1.5 py-0.5 font-mono text-[10px] sm:inline">
                /
              </kbd>
            ) : null}
            {searchQuery ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchRef.current?.focus();
                }}
                aria-label="Clear task search"
                className="text-muted-foreground hover:text-foreground -mr-2 inline-flex size-9 items-center justify-center rounded-md"
              >
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setFiltersOpen((open) => !open)}
            aria-label="Filters"
            aria-expanded={filtersOpen}
            aria-controls="task-filters"
            className={cn(
              'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors',
              filtersOpen || activeFilterCount > 0
                ? 'border-primary/40 bg-primary/10 text-primary'
                : 'bg-card text-muted-foreground hover:text-foreground',
            )}
          >
            <ListFilter className="size-4" aria-hidden />
            <span className="hidden sm:inline">Filters</span>
            {activeFilterCount > 0 ? (
              <span className="bg-primary text-primary-foreground inline-flex min-w-5 items-center justify-center rounded-full text-[10px]">
                {activeFilterCount}
              </span>
            ) : null}
          </button>
        </div>

        <div className="flex min-w-0 items-center gap-2">
          <div
            role="group"
            aria-label="Task status"
            className="bg-bg-sunken grid grid-cols-2 gap-0.5 rounded-lg border p-0.5"
          >
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-pressed={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={cn(
                  'min-h-10 rounded-md px-4 text-xs font-medium transition-colors sm:min-h-8',
                  statusFilter === tab.id
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-1.5">
            <label className="bg-bg-sunken text-muted-foreground flex min-h-8 items-center gap-1.5 rounded-lg border px-2 text-[11px]">
              <ArrowUpDown className="size-3.5" aria-hidden />
              <span className="sr-only">Sort tasks</span>
              <select
                value={sort}
                onChange={(event) => setSort(event.target.value as TaskSort)}
                className="bg-transparent outline-none"
                aria-label="Sort tasks"
              >
                <option value="default">Default</option>
                <option value="due">Due date</option>
                <option value="priority">Priority</option>
                <option value="recent">Recently updated</option>
              </select>
            </label>
            {overdueCount > 0 ? (
              <span className="bg-destructive/10 text-destructive rounded-full px-2.5 py-1 text-[11px] font-medium">
                {overdueCount} overdue
              </span>
            ) : null}
            <span className="bg-bg-sunken text-muted-foreground rounded-full px-2.5 py-1 text-[11px] tabular-nums">
              {filteredTasks === null ? '-' : taskResultSummary(count, hasActiveFilters)}
            </span>
          </div>
        </div>

        {hasActiveFilters ? (
          // Each chip's name starts with its visible text ("Domain: Health"), so
          // a voice user can say what they see. "Remove domain filter Health"
          // did not contain it.
          <div role="group" aria-label="Active filters" className="flex flex-wrap gap-1.5">
            {searchQuery.trim() ? (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  searchRef.current?.focus();
                }}
                aria-label={`Search: ${searchQuery.trim()}, remove filter`}
                className="bg-primary/10 text-primary hover:bg-primary/15 inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full px-3 text-xs font-medium"
              >
                <span className="max-w-48 truncate">Search: {searchQuery.trim()}</span>
                <X className="size-3.5 shrink-0" aria-hidden />
              </button>
            ) : null}
            {activeProjectName ? (
              <button
                type="button"
                onClick={() => setProjectFilter('')}
                aria-label={`Project: ${activeProjectName}, remove filter`}
                className="bg-bg-sunken text-muted-foreground hover:text-foreground inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-xs font-medium"
              >
                <span className="max-w-48 truncate">Project: {activeProjectName}</span>
                <X className="size-3.5 shrink-0" aria-hidden />
              </button>
            ) : null}
            {activeDomainName ? (
              <button
                type="button"
                onClick={() => setDomainFilter('')}
                aria-label={`Domain: ${activeDomainName}, remove filter`}
                className="bg-bg-sunken text-muted-foreground hover:text-foreground inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border px-3 text-xs font-medium"
              >
                <span className="max-w-48 truncate">Domain: {activeDomainName}</span>
                <X className="size-3.5 shrink-0" aria-hidden />
              </button>
            ) : null}
          </div>
        ) : null}

        {filtersOpen ? (
          <div
            id="task-filters"
            className="grid gap-2 border-t pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          >
            <label className="text-muted-foreground flex flex-col gap-1.5 text-xs font-medium">
              Project
              <select
                value={visibleProjectFilter}
                onChange={(event) => setProjectFilter(event.target.value)}
                className="input min-h-11"
              >
                <option value="">All projects</option>
                {(data?.activeProjects ?? [])
                  .filter((project) => matchesOrgContext(project.orgId, ctx))
                  .sort((a, b) => compareProjects(a, b, 'name'))
                  .map((project) => (
                    <option key={project.id} value={project.id}>
                      {project.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="text-muted-foreground flex flex-col gap-1.5 text-xs font-medium">
              Domain
              <select
                value={visibleDomainFilter}
                onChange={(event) => setDomainFilter(event.target.value)}
                className="input min-h-11"
              >
                <option value="">All domains</option>
                {(data?.activeDomains ?? []).map((domain) => (
                  <option key={domain.id} value={domain.id}>
                    {domain.archivedAt ? `${domain.name} (archived)` : domain.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={clearFilters}
              disabled={!hasActiveFilters}
              className="text-muted-foreground hover:bg-accent hover:text-foreground min-h-11 self-end rounded-lg px-3 text-xs font-medium disabled:opacity-40"
            >
              Clear filters
            </button>
          </div>
        ) : null}
      </section>

      <div ref={containerRef} tabIndex={-1}>
        {filteredTasks === null ? (
          <LoadingStatus label="Loading tasks">
            <SkeletonRows />
          </LoadingStatus>
        ) : filteredTasks.length === 0 ? (
          <EmptyState
            statusFilter={statusFilter}
            filtered={hasActiveFilters}
            onClearFilters={() => {
              clearFilters();
              // The button goes away with the empty state, so keep focus here.
              containerRef.current?.focus();
            }}
            onAdd={() => openWorkLogger('task')}
            onViewOpen={() => setStatusFilter('open')}
          />
        ) : (
          <ul className="flex flex-col gap-2">
            {filteredTasks.map(({ task, project, organization }) => (
              <TaskRow
                key={task.id}
                task={task}
                today={today}
                projectName={project?.name}
                projectColor={project?.color}
                organizationName={ctx === 'all' ? (organization?.name ?? 'Personal') : undefined}
                organizationColor={
                  ctx === 'all' ? (organization?.color ?? PERSONAL_COLOR) : undefined
                }
                removalFocus={{ remember, forget }}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
