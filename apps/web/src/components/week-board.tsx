'use client';

import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { addDays, format, startOfWeek } from 'date-fns';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { getDb, isoDay, weekDays } from '@ops-dashboard/core';
import type { Priority, Project, Task } from '@ops-dashboard/core';
import { rescheduleTask } from '@/lib/tasks';
import { saveErrorMessage } from '@/lib/save-error';
import { tasksByScheduledDay } from '@/lib/task-dates';
import { useAppStore } from '@/lib/app-store';
import { DRAG_ANNOUNCEMENTS } from '@/lib/drag-announcements';
import { calendarInstant, compareCalendarTasks } from '@/lib/calendar-agenda';
import { OrgLaneLegend, useOrgLanes } from '@/components/org-legend';
import { cn } from '@ops-dashboard/ui';
import { useLiveSettings } from '@/lib/use-settings';
import { useToday } from '@/lib/use-today';
import { weekRangeLabel } from '@/lib/calendar-label';

const PRIORITY_COLOR: Record<Priority, string> = {
  0: 'transparent',
  1: 'var(--color-priority-low)',
  2: 'var(--color-priority-med)',
  3: 'var(--color-priority-urgent)',
};

// dnd-kit's default instructions tell screen reader users to press Space to
// pick a card up and use the arrow keys to move it. This board installs only a
// pointer sensor, so describe what the keyboard actually does.
const WEEK_SCREEN_READER_INSTRUCTIONS = {
  draggable:
    'Press Enter to open this task, where its date can be changed. Dragging between days needs a pointer.',
};

export function WeekBoard() {
  const weekStartsOn = useLiveSettings().weekStartsOn;
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const days = weekDays(anchor, weekStartsOn);
  const weekStart = startOfWeek(anchor, { weekStartsOn });
  const weekEnd = addDays(weekStart, 6);

  const tasks = useLiveQuery(async () => {
    const all = await getDb().tasks.toArray();
    return all.filter((t) => !t.deletedAt && t.status !== 'archived');
  });
  const projectsMap = useLiveQuery(async () => {
    const all = await getDb().projects.toArray();
    return new Map(all.filter((p) => !p.deletedAt).map((p) => [p.id, p]));
  });
  const lanes = useOrgLanes(projectsMap);
  const visibleTasks = (tasks ?? []).filter((t) => lanes.visible(t));
  // One pass over every task instead of one per day column.
  const tasksByDay = tasksByScheduledDay(visibleTasks);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const [dropError, setDropError] = useState<string | null>(null);

  function onDragEnd(e: DragEndEvent) {
    const id = String(e.active.id);
    const target = e.over?.id ? String(e.over.id) : null;
    if (!target) return;
    setDropError(null);
    // The validator can refuse a day (a recurring task's end date precedes
    // it). Without a catch the card just snapped back and the rejection went
    // unhandled, so say why instead.
    rescheduleTask(id, target).catch((err: unknown) =>
      setDropError(saveErrorMessage('Could not move that task.', err)),
    );
  }

  const today = useToday();

  return (
    <div className="flex h-full min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="bg-card flex items-center rounded-md border p-0.5">
          <button
            type="button"
            aria-label="Previous week"
            onClick={() => setAnchor((d) => addDays(d, -7))}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 items-center justify-center rounded"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => setAnchor(new Date())}
            className="text-muted-foreground hover:bg-accent hover:text-foreground h-10 border-x px-3 text-xs font-medium"
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next week"
            onClick={() => setAnchor((d) => addDays(d, 7))}
            className="text-muted-foreground hover:bg-accent hover:text-foreground inline-flex size-10 items-center justify-center rounded"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
        <span
          aria-live="polite"
          className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs font-medium"
        >
          <CalendarDays className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{weekRangeLabel(weekStart, weekEnd)}</span>
        </span>
        {lanes.showLegend ? (
          <div className="ml-auto">
            <OrgLaneLegend lanes={lanes.lanes} hidden={lanes.hidden} onToggle={lanes.toggle} />
          </div>
        ) : null}
      </div>
      {dropError ? (
        <p role="alert" className="text-destructive text-xs">
          {dropError}
        </p>
      ) : null}
      <DndContext
        sensors={sensors}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements: DRAG_ANNOUNCEMENTS,
          screenReaderInstructions: WEEK_SCREEN_READER_INSTRUCTIONS,
        }}
      >
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:min-h-[420px] sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
          {days.map((day) => {
            const dayIso = isoDay(day);
            // Timed tasks by start time, then the rest, as the calendar agenda
            // orders a day. Database order put a 14:00 task above a 09:00 one.
            const dayTasks = [...(tasksByDay.get(dayIso) ?? [])].sort(compareCalendarTasks);
            return (
              <DayColumn
                key={dayIso}
                day={day}
                isoDate={dayIso}
                isToday={dayIso === today}
                tasks={dayTasks}
                loading={tasks === undefined}
                projectsMap={projectsMap ?? new Map()}
                laneColor={(task) => lanes.colorOf(lanes.laneOf(task))}
              />
            );
          })}
        </div>
      </DndContext>
    </div>
  );
}

function DayColumn({
  day,
  isoDate,
  isToday,
  tasks,
  loading,
  projectsMap,
  laneColor,
}: {
  day: Date;
  isoDate: string;
  isToday: boolean;
  tasks: Task[];
  /** Before the first read every column counted 0 and said "No scheduled work". */
  loading: boolean;
  projectsMap: Map<string, Project>;
  laneColor: (task: Task) => string;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: isoDate,
    data: { label: format(day, 'EEEE, MMMM d') },
  });
  return (
    <div
      ref={setNodeRef}
      aria-current={isToday ? 'date' : undefined}
      className={cn(
        'surface-flat flex min-h-40 min-w-0 scrollbar-thin flex-col overflow-y-auto p-2 transition-colors sm:h-full sm:min-h-[200px]',
        isOver && 'border-primary/50 bg-primary/5',
      )}
    >
      <div className="mb-2 flex items-baseline justify-between px-1">
        {/* The visible "Mon" over "3" has no month, so the heading carries
            the full date for screen readers. */}
        <h2>
          <span className="sr-only">{format(day, 'EEEE, MMMM d')}</span>
          <span
            aria-hidden
            className="text-subtle-foreground block font-mono text-[10px] tracking-[0.18em] uppercase"
          >
            {format(day, 'EEE')}
          </span>
          <span
            aria-hidden
            className={cn(
              'block text-lg leading-none font-semibold tracking-tight',
              isToday && 'text-primary',
            )}
          >
            {format(day, 'd')}
          </span>
        </h2>
        {loading ? null : (
          <span className="text-subtle-foreground font-mono text-[10px]">
            <span aria-hidden>{tasks.length}</span>
            <span className="sr-only">
              {tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}
            </span>
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1">
        {tasks.map((t) => (
          <WeekTaskCard key={t.id} task={t} projectsMap={projectsMap} laneColor={laneColor(t)} />
        ))}
        {tasks.length === 0 && !loading ? (
          <div className="text-subtle-foreground flex min-h-20 items-center justify-center rounded border border-dashed px-3 text-center text-[11px]">
            No scheduled work
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function WeekTaskCard({
  task,
  projectsMap,
  laneColor,
}: {
  task: Task;
  projectsMap: Map<string, Project>;
  laneColor: string;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    data: { label: task.title },
  });
  const openEdit = useAppStore((s) => s.openEdit);
  const style: React.CSSProperties = {
    ...(transform
      ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 50 }
      : {}),
  };

  const project = task.projectId ? projectsMap.get(task.projectId) : undefined;
  // A synced row can carry an unparseable `startAt`, and date-fns `format`
  // throws `RangeError` on the Invalid Date that produces.
  const startsAt = calendarInstant(task.startAt);
  // The board keeps finished tasks so the week reads as it went, like the
  // Today rail, but drew them exactly like open work.
  const done = task.status === 'done';

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      aria-label={`Open ${task.title}${done ? ', done' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        openEdit(task.id);
      }}
      // dnd-kit makes the card a focusable role="button", but only a pointer
      // sensor is installed, so without this Enter and Space did nothing.
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openEdit(task.id);
        }
      }}
      className={cn(
        'surface-flat relative min-w-0 cursor-grab touch-none px-2 py-1.5 text-[12px] select-none',
        'hover:border-border-strong',
        done && 'text-muted-foreground',
        isDragging && 'cursor-grabbing opacity-80 shadow-lg',
      )}
    >
      <span
        aria-hidden
        className="absolute inset-y-1 left-0 w-[3px] rounded-r-full"
        style={{ background: PRIORITY_COLOR[task.priority], opacity: task.priority ? 1 : 0 }}
      />
      <div className="ml-2 flex min-w-0 items-center gap-1.5">
        <span
          aria-hidden
          className="size-1.5 shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)]"
          style={{ background: laneColor }}
        />
        <span className={cn('min-w-0 truncate', done && 'line-through')}>{task.title}</span>
      </div>
      <div className="mt-0.5 ml-2 flex min-w-0 items-center gap-1.5">
        {startsAt ? (
          <span className="text-subtle-foreground font-mono text-[10px]">
            {format(startsAt, 'HH:mm')}
          </span>
        ) : null}
        {project ? (
          <span className="bg-accent text-accent-foreground inline-flex min-w-0 items-center gap-1 rounded px-1 py-px text-[10px]">
            <span
              aria-hidden
              className="size-1.5 rounded-full"
              style={{ background: project.color }}
            />
            <span className="max-w-[72px] min-w-0 truncate">{project.name}</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}
