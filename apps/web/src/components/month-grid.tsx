'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { addMonths, format, isSameMonth } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { getDb, isoDay, monthGrid } from '@ops-dashboard/core';
import type { Project } from '@ops-dashboard/core';
import { useAppStore } from '@/lib/app-store';
import { compareCalendarTasks } from '@/lib/calendar-agenda';
import { taskOnScheduleGrid, tasksByScheduledDay } from '@/lib/task-dates';
import { OrgLaneLegend, useOrgLanes } from '@/components/org-legend';
import { cn } from '@ops-dashboard/ui';
import { useLiveSettings } from '@/lib/use-settings';
import { useToday } from '@/lib/use-today';

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function MonthGrid() {
  const weekStartsOn = useLiveSettings().weekStartsOn;
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const days = monthGrid(anchor, weekStartsOn);
  const labels = weekStartsOn === 1 ? WEEKDAY_LABELS : ['Sun', ...WEEKDAY_LABELS.slice(0, 6)];

  const tasks = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return all.filter(taskOnScheduleGrid);
  });
  const projectsMap = useLiveQuery(async () => {
    const all = await getDb().projects.toArray();
    return new Map<string, Project>(all.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  });

  const lanes = useOrgLanes(projectsMap);
  // Timed tasks by start time, then the rest, as the calendar agenda orders a
  // day. In database order a cell's three previews were whichever tasks were
  // created first, and the day detail put 14:00 above 09:00.
  const visibleTasks = (tasks ?? []).filter((t) => lanes.visible(t)).sort(compareCalendarTasks);
  // Before the first read every day counted 0 tasks and the detail pane said
  // "Nothing scheduled.", so leave the counts out until the tasks arrive.
  const loading = tasks === undefined;
  // One pass over the tasks instead of one per cell: the list holds every
  // scheduled task, not just this month's.
  const tasksByDay = tasksByScheduledDay(visibleTasks);

  const today = useToday();
  const [selected, setSelected] = useState<string | null>(null);
  const selectedDay = selected ?? today;
  const selectedTasks = tasksByDay.get(selectedDay) ?? [];
  const openEdit = useAppStore((s) => s.openEdit);

  function moveMonth(amount: number) {
    const next = addMonths(anchor, amount);
    setAnchor(next);
    setSelected(isoDay(next));
  }

  return (
    <div className="grid h-full min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_280px]">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="bg-card flex items-center rounded-md border p-0.5">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => moveMonth(-1)}
              className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 items-center justify-center rounded"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = new Date();
                setAnchor(next);
                setSelected(isoDay(next));
              }}
              className="text-muted-foreground hover:bg-accent hover:text-foreground h-10 border-x px-3 text-xs font-medium"
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => moveMonth(1)}
              className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 items-center justify-center rounded"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <span aria-live="polite" className="ml-1 text-sm font-semibold md:ml-2">
            {format(anchor, 'MMMM yyyy')}
          </span>
          {lanes.showLegend ? (
            <div className="min-w-0 md:ml-auto">
              <OrgLaneLegend lanes={lanes.lanes} hidden={lanes.hidden} onToggle={lanes.toggle} />
            </div>
          ) : null}
        </div>
        <div className="border-border bg-border grid min-w-0 grid-cols-7 gap-px overflow-hidden rounded-lg border">
          {labels.map((d) => (
            <div
              key={d}
              className="bg-bg-rail text-subtle-foreground px-1 py-1.5 text-center font-mono text-[9px] tracking-[0.08em] uppercase sm:px-2 sm:text-[10px] sm:tracking-[0.18em]"
            >
              {d}
            </div>
          ))}
          {days.map((day) => {
            const iso = isoDay(day);
            const dayTasks = tasksByDay.get(iso) ?? [];
            const inMonth = isSameMonth(day, anchor);
            const isToday = iso === today;
            const isSelected = iso === selectedDay;
            return (
              <button
                key={iso}
                type="button"
                onClick={() => setSelected(iso)}
                aria-pressed={isSelected}
                aria-current={isToday ? 'date' : undefined}
                aria-label={
                  loading
                    ? format(day, 'MMMM d')
                    : `${format(day, 'MMMM d')}, ${dayTasks.length} ${dayTasks.length === 1 ? 'task' : 'tasks'}`
                }
                className={cn(
                  'bg-card flex min-h-[54px] min-w-0 flex-col gap-1 p-1.5 text-left transition-colors sm:min-h-[88px] sm:p-2',
                  !inMonth && 'bg-bg-sunken text-muted-foreground/60',
                  isSelected && 'ring-primary/60 ring-2 ring-inset',
                )}
              >
                <span className="flex w-full items-center justify-between gap-1">
                  <span
                    className={cn(
                      'font-mono text-xs',
                      isToday &&
                        'bg-primary text-primary-foreground inline-flex size-5 items-center justify-center rounded-full',
                    )}
                  >
                    {format(day, 'd')}
                  </span>
                  {dayTasks.length > 0 ? (
                    <span className="text-subtle-foreground font-mono text-[9px] sm:hidden">
                      {dayTasks.length}
                    </span>
                  ) : null}
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <div className="flex flex-wrap gap-0.5 sm:hidden">
                    {dayTasks.slice(0, 4).map((t) => (
                      <span
                        key={t.id}
                        aria-hidden
                        className="size-1.5 rounded-full"
                        style={{ background: lanes.colorOf(lanes.laneOf(t)) }}
                      />
                    ))}
                    {dayTasks.length > 4 ? (
                      <span className="text-subtle-foreground font-mono text-[9px]">
                        +{dayTasks.length - 4}
                      </span>
                    ) : null}
                  </div>
                  {dayTasks.slice(0, 3).map((t) => (
                    <span
                      key={t.id}
                      className="hidden min-w-0 items-center gap-1 truncate text-[11px] sm:flex"
                    >
                      <span
                        aria-hidden
                        className="size-1.5 rounded-full"
                        style={{ background: lanes.colorOf(lanes.laneOf(t)) }}
                      />
                      <span className={cn('truncate', t.status === 'done' && 'line-through')}>
                        {t.title}
                      </span>
                    </span>
                  ))}
                  {dayTasks.length > 3 ? (
                    <span className="text-subtle-foreground hidden font-mono text-[10px] sm:inline">
                      +{dayTasks.length - 3}
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      </div>
      <aside className="surface flex h-full min-h-[280px] min-w-0 flex-col overflow-hidden lg:min-h-[400px]">
        <header className="border-hairline border-b px-4 py-3">
          <div className="text-subtle-foreground font-mono text-[10px] tracking-[0.22em] uppercase">
            Day detail
          </div>
          <div className="mt-1 text-base font-semibold tracking-tight">
            {format(new Date(`${selectedDay}T00:00:00`), 'EEEE, MMMM d')}
          </div>
        </header>
        <div className="flex-1 scrollbar-thin overflow-y-auto p-3">
          {selectedTasks.length === 0 ? (
            <div className="text-muted-foreground px-2 py-6 text-center text-xs">
              {loading ? 'Loading tasks.' : 'Nothing scheduled.'}
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {selectedTasks.map((t) => {
                const project = t.projectId ? projectsMap?.get(t.projectId) : undefined;
                // The grid keeps finished tasks, but listed them exactly like
                // open work.
                const done = t.status === 'done';
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => openEdit(t.id)}
                      className={cn(
                        'surface-flat hover:border-border-strong flex w-full flex-col gap-1 px-2.5 py-2 text-left text-sm',
                        done && 'text-muted-foreground',
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden
                          className="size-1.5 shrink-0 rounded-full"
                          style={{ background: lanes.colorOf(lanes.laneOf(t)) }}
                        />
                        <span className={cn('truncate', done && 'line-through')}>
                          {t.title}
                          {done ? <span className="sr-only">, done</span> : null}
                        </span>
                      </div>
                      {project ? (
                        <div className="text-subtle-foreground ml-3.5 flex items-center gap-1 text-[10px]">
                          <span
                            aria-hidden
                            className="size-1.5 rounded-full"
                            style={{ background: project.color }}
                          />
                          <span className="truncate">{project.name}</span>
                        </div>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>
    </div>
  );
}
