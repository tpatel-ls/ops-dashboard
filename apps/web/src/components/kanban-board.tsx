'use client';

import {
  DndContext,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';

import { useLiveQuery } from 'dexie-react-hooks';
import {
  CalendarClock,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Loader2,
  Pencil,
  Plus,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getDb, matchesOrgContext, PERSONAL_COLOR } from '@ops-dashboard/core';
import type { Organization, Project, Task } from '@ops-dashboard/core';
import { cn } from '@ops-dashboard/ui';
import { useAppStore } from '@/lib/app-store';
import { DRAG_ANNOUNCEMENTS } from '@/lib/drag-announcements';
import { taskDueOrScheduledDay } from '@/lib/task-dates';
import { nextBoardColumn, previousBoardColumn } from '@/lib/board-actions';
import { taskLane } from '@/lib/org-lanes';
import { taskDateLabel } from '@/lib/task-presentation';
import {
  SIMPLE_KANBAN_COLUMNS,
  simpleKanbanColumn,
  statusForKanbanDrop,
  statusForSimpleKanbanColumn,
  type SimpleKanbanColumn,
  type SimpleKanbanColumnId,
} from '@/lib/simple-kanban';
import { compareCompletedTasks, compareTasks } from '@/lib/task-query';
import { addTask, setTaskStatus } from '@/lib/tasks';
import { useOrgStore } from '@/lib/org-store';
import { useToday } from '@/lib/use-today';
import { saveErrorMessage } from '@/lib/save-error';
import { countLabel } from '@/lib/count-label';

const PRIORITY_LABEL = ['', '', 'Important', 'Critical'] as const;

// dnd-kit's default instructions tell screen reader users to press Space to
// pick a card up and use the arrow keys to move it. This board installs only a
// pointer sensor, so describe what the keyboard actually does.
const KANBAN_SCREEN_READER_INSTRUCTIONS = {
  draggable:
    'Press Enter to open this task, where its status can be changed. Dragging between columns needs a pointer.',
};

/** Moves a task to a status and reports a failure on the board. */
/**
 * `follow` names the card control (`data-move-focus`) that should take focus
 * once the card lands in its new lane.
 */
type MoveTask = (taskId: string, status: Task['status'], follow?: string) => Promise<void>;

export function KanbanBoard() {
  const today = useToday();
  const data = useLiveQuery(async () => {
    const db = getDb();
    const [tasks, projects, organizations] = await Promise.all([
      db.tasks.toArray(),
      db.projects.toArray(),
      db.organizations.toArray(),
    ]);
    return {
      tasks: tasks.filter((task) => !task.deletedAt && task.status !== 'archived'),
      projects: projects.filter((project) => !project.deletedAt),
      // Archived organizations too: they only name the cards here, and a task
      // in one was labelled "Personal".
      organizations: organizations.filter((organization) => !organization.deletedAt),
    };
  });

  const projectsMap = useMemo(
    () => new Map((data?.projects ?? []).map((project) => [project.id, project])),
    [data?.projects],
  );
  const organizationsMap = useMemo(
    () =>
      new Map((data?.organizations ?? []).map((organization) => [organization.id, organization])),
    [data?.organizations],
  );
  const ctx = useOrgStore((state) => state.ctx);
  const scopedTasks = useMemo(
    () => (data?.tasks ?? []).filter((task) => matchesOrgContext(taskLane(task, projectsMap), ctx)),
    [ctx, data?.tasks, projectsMap],
  );
  const addOverrides: Partial<Task> = ctx !== 'all' && ctx !== 'personal' ? { orgId: ctx } : {};
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function tasksForColumn(columnId: SimpleKanbanColumnId): Task[] {
    // Lanes were in database order, so overdue and critical cards sat wherever
    // they were created and Done opened on its oldest work. Order them as the
    // task list does.
    return scopedTasks
      .filter((task) => simpleKanbanColumn(task.status) === columnId)
      .sort(columnId === 'done' ? compareCompletedTasks : compareTasks);
  }

  // Every status write on the board (a drop, a card's check, a lane arrow)
  // used to be fired and forgotten, so a rejected write was an unhandled
  // rejection and the card simply stayed in its lane with nothing said.
  const [moveError, setMoveError] = useState<string | null>(null);

  // A card that changes lane is remounted in the new column, so the lane
  // arrow or check that moved it was gone and focus fell to the page body. A
  // keyboard user moving a card along the board had to find it again after
  // every step. Follow the card to its new lane instead.
  const boardRef = useRef<HTMLDivElement>(null);
  const followFocus = useRef<{ taskId: string; control: string; tasks: Task[] } | null>(null);

  useEffect(() => {
    const pending = followFocus.current;
    const board = boardRef.current;
    if (!pending || !board || scopedTasks === pending.tasks) return;
    followFocus.current = null;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const card = Array.from(board.querySelectorAll<HTMLElement>('[data-kanban-card]')).find(
      (element) => element.dataset.kanbanCard === pending.taskId,
    );
    if (!card) return;
    (card.querySelector<HTMLElement>(`[data-move-focus="${pending.control}"]`) ?? card).focus();
  }, [scopedTasks]);

  async function moveTask(taskId: string, status: Task['status'], follow?: string) {
    setMoveError(null);
    followFocus.current = follow ? { taskId, control: follow, tasks: scopedTasks } : null;
    try {
      await setTaskStatus(taskId, status);
    } catch (err) {
      followFocus.current = null;
      setMoveError(saveErrorMessage('Could not move this task.', err));
    }
  }

  function onDragEnd(event: DragEndEvent) {
    if (!event.over) return;
    const taskId = String(event.active.id);
    const task = scopedTasks.find((candidate) => candidate.id === taskId);
    if (!task) return;
    const columnId = String(event.over.id) as SimpleKanbanColumnId;
    const status = statusForKanbanDrop(task.status, columnId);
    if (status) void moveTask(taskId, status);
  }

  return (
    <div ref={boardRef} className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-3 px-1">
        <p className="text-muted-foreground text-sm">
          <span className="md:hidden">Swipe between lanes.</span>
          <span className="hidden md:inline">Drag a task to change its status.</span>
        </p>
        {data === undefined ? null : (
          <span className="bg-bg-sunken text-muted-foreground rounded-full px-2.5 py-1 text-xs tabular-nums">
            {scopedTasks.length} {scopedTasks.length === 1 ? 'task' : 'tasks'}
          </span>
        )}
      </div>
      {moveError ? (
        <p role="alert" className="text-destructive px-1 text-xs">
          {moveError}
        </p>
      ) : null}
      <DndContext
        sensors={sensors}
        onDragEnd={onDragEnd}
        accessibility={{
          announcements: DRAG_ANNOUNCEMENTS,
          screenReaderInstructions: KANBAN_SCREEN_READER_INSTRUCTIONS,
        }}
      >
        <div className="-mx-3 flex snap-x snap-mandatory scrollbar-thin gap-3 overflow-x-auto px-3 pb-3 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0">
          {SIMPLE_KANBAN_COLUMNS.map((column, index) => (
            <KanbanColumn
              key={column.id}
              column={column}
              tasks={tasksForColumn(column.id)}
              loading={data === undefined}
              projectsMap={projectsMap}
              organizationsMap={organizationsMap}
              showOrganization={ctx === 'all'}
              addOverrides={addOverrides}
              position={index + 1}
              today={today}
              onMove={moveTask}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}

function KanbanColumn({
  column,
  tasks,
  loading,
  projectsMap,
  organizationsMap,
  showOrganization,
  addOverrides,
  position,
  today,
  onMove,
}: {
  column: SimpleKanbanColumn;
  tasks: Task[];
  /** Before the first read every lane counted 0 and said "No tasks here". */
  loading: boolean;
  projectsMap: Map<string, Project>;
  organizationsMap: Map<string, Organization>;
  showOrganization: boolean;
  addOverrides: Partial<Task>;
  position: number;
  today: string;
  onMove: MoveTask;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: column.id, data: { label: column.label } });
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function addToColumn(event: React.FormEvent) {
    event.preventDefault();
    const input = title.trim();
    if (!input || saving) return;
    setSaving(true);
    setError(null);
    try {
      await addTask(input, {
        status: statusForSimpleKanbanColumn(column.id),
        ...addOverrides,
      });
      setTitle('');
    } catch (err) {
      setError(saveErrorMessage('Could not add task.', err));
    } finally {
      setSaving(false);
      // The field is disabled while the task saves, which drops its focus. Hand
      // it back on failure too: the draft is kept there for another try, and
      // leaving focus on the page body meant clicking back in to fix it.
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }

  return (
    <section
      ref={setNodeRef}
      aria-labelledby={`board-${column.id}`}
      className={cn(
        'surface-flat flex min-h-[62vh] w-[calc(100vw-2rem)] max-w-[380px] shrink-0 snap-center flex-col overflow-hidden p-2.5 transition-colors md:min-h-[560px] md:w-auto md:max-w-none md:snap-none',
        isOver && 'border-primary/55 bg-primary/5',
      )}
    >
      <header className="mb-2 flex items-center gap-2 px-1.5 py-1">
        <span className="size-2.5 rounded-full" style={{ background: column.color }} aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 id={`board-${column.id}`} className="text-sm font-semibold">
            {column.label}
          </h2>
          <p className="text-subtle-foreground mt-0.5 text-[11px]">
            {column.description}
            <span className="md:hidden"> · Lane {position} of 3</span>
          </p>
        </div>
        {loading ? null : (
          <span className="bg-bg-sunken text-muted-foreground ml-auto rounded-full px-2 py-0.5 text-xs tabular-nums">
            <span aria-hidden>{tasks.length}</span>
            <span className="sr-only">{countLabel(tasks.length, 'task')}</span>
          </span>
        )}
      </header>

      <div className="flex min-h-24 flex-1 scrollbar-thin flex-col gap-2 overflow-y-auto">
        {tasks.length > 0 ? (
          tasks.map((task) => (
            <KanbanCard
              key={task.id}
              task={task}
              project={task.projectId ? projectsMap.get(task.projectId) : undefined}
              organizationId={taskLane(task, projectsMap)}
              organizationsMap={organizationsMap}
              showOrganization={showOrganization}
              onMove={onMove}
              today={today}
            />
          ))
        ) : loading ? null : (
          <p className="text-subtle-foreground flex min-h-24 items-center justify-center rounded-lg border border-dashed px-4 text-center text-xs">
            No tasks here
          </p>
        )}
      </div>

      <form
        onSubmit={addToColumn}
        aria-label={`Add task to ${column.label}`}
        className="bg-input focus-within:border-ring mt-2 flex min-w-0 items-center gap-1.5 rounded-lg border px-2 py-1.5"
      >
        <Plus className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <input
          ref={inputRef}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setError(null);
          }}
          placeholder="Add task"
          aria-label={`New task in ${column.label}`}
          disabled={saving}
          className="placeholder:text-subtle-foreground min-h-8 min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
        <button
          type="submit"
          disabled={!title.trim() || saving}
          aria-label={`Add task to ${column.label}`}
          className="text-primary hover:bg-primary/10 inline-flex size-9 shrink-0 items-center justify-center rounded-md transition-colors disabled:opacity-40"
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Plus className="size-4" aria-hidden />
          )}
        </button>
      </form>
      <span className={cn('mt-1 min-h-4 px-1 text-[11px]', error && 'text-destructive')}>
        {saving ? 'Adding…' : error}
      </span>
      {error ? (
        <span role="alert" className="sr-only">
          {error}. Your draft is still available.
        </span>
      ) : null}
    </section>
  );
}

function KanbanCard({
  task,
  project,
  organizationId,
  organizationsMap,
  showOrganization,
  today,
  onMove,
}: {
  task: Task;
  project?: Project;
  organizationId?: string;
  organizationsMap: Map<string, Organization>;
  showOrganization: boolean;
  /** The current local day, from the board's `useToday()`. */
  today: string;
  onMove: MoveTask;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    data: { label: task.title },
  });
  const openEdit = useAppStore((state) => state.openEdit);
  const organization = organizationId ? organizationsMap.get(organizationId) : undefined;
  const dateValue = taskDueOrScheduledDay(task);
  const overdue = Boolean(task.status !== 'done' && dateValue && dateValue < today);
  const dateLabel = dateValue ? taskDateLabel(dateValue, today, task.status === 'done') : null;
  const currentColumn = simpleKanbanColumn(task.status) ?? 'todo';
  const previousColumn = previousBoardColumn(currentColumn);
  const nextColumn = nextBoardColumn(currentColumn);
  const style: React.CSSProperties | undefined = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, zIndex: 50 }
    : undefined;

  return (
    <article
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      data-kanban-card={task.id}
      aria-label={`Open ${task.title}`}
      onClick={() => openEdit(task.id)}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openEdit(task.id);
        }
      }}
      className={cn(
        'surface-flat group hover:border-border-strong min-w-0 cursor-grab touch-auto p-3 transition-all select-none',
        isDragging && 'cursor-grabbing opacity-80 shadow-lg',
      )}
    >
      <div className="flex items-start gap-2">
        <p className="line-clamp-3 min-w-0 flex-1 text-sm leading-5 font-medium">{task.title}</p>
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            openEdit(task.id);
          }}
          aria-label={`Edit ${task.title}`}
          title="Edit task"
          className="text-muted-foreground hover:bg-accent hover:text-foreground -m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors"
        >
          <Pencil className="size-3.5" aria-hidden />
        </button>
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            void onMove(task.id, task.status === 'done' ? 'todo' : 'done', 'toggle');
          }}
          data-move-focus="toggle"
          aria-label={
            task.status === 'done' ? `Move ${task.title} to To do` : `Complete ${task.title}`
          }
          className={cn(
            '-m-2 inline-flex size-11 shrink-0 items-center justify-center rounded-full transition-colors',
            task.status === 'done'
              ? 'text-success'
              : 'text-muted-foreground hover:bg-success/10 hover:text-success',
          )}
        >
          <span
            className={cn(
              'inline-flex size-[18px] items-center justify-center rounded-full border',
              task.status === 'done' && 'border-success bg-success text-white',
            )}
            aria-hidden
          >
            {task.status === 'done' ? <Check className="size-3" strokeWidth={3} /> : null}
          </span>
        </button>
      </div>
      <div className="text-muted-foreground mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
        {dateLabel ? (
          <span
            className={cn(
              'bg-bg-sunken inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
              overdue && 'bg-destructive/10 text-destructive',
            )}
          >
            {overdue ? (
              <CircleAlert className="size-3" aria-hidden />
            ) : (
              <CalendarClock className="size-3" aria-hidden />
            )}
            {dateLabel}
          </span>
        ) : null}
        {task.status === 'blocked' ? (
          <span className="bg-destructive/12 text-destructive rounded-full px-2 py-0.5 font-medium">
            Blocked
          </span>
        ) : null}
        {task.priority >= 2 ? (
          <span
            className={cn(
              'rounded-full px-2 py-0.5 font-medium',
              task.priority === 3
                ? 'bg-destructive/12 text-destructive'
                : 'bg-warning/12 text-warning',
            )}
          >
            {PRIORITY_LABEL[task.priority]}
          </span>
        ) : null}
        {project ? (
          <span className="bg-bg-sunken inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5">
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ background: project.color }}
              aria-hidden
            />
            <span className="max-w-32 truncate">{project.name}</span>
          </span>
        ) : null}
        {showOrganization ? (
          <span className="bg-bg-sunken inline-flex min-w-0 items-center gap-1.5 rounded-full px-2 py-0.5">
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ background: organization?.color ?? PERSONAL_COLOR }}
              aria-hidden
            />
            <span className="max-w-28 truncate">{organization?.name ?? 'Personal'}</span>
          </span>
        ) : null}
      </div>
      <div className="mt-1 flex justify-end gap-0.5 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
        {previousColumn ? (
          <BoardMoveButton
            task={task}
            column={previousColumn}
            direction="previous"
            onMove={onMove}
            icon={<ChevronLeft className="size-4" aria-hidden />}
          />
        ) : null}
        {nextColumn ? (
          <BoardMoveButton
            task={task}
            column={nextColumn}
            direction="next"
            onMove={onMove}
            icon={<ChevronRight className="size-4" aria-hidden />}
          />
        ) : null}
      </div>
    </article>
  );
}

function BoardMoveButton({
  task,
  column,
  direction,
  icon,
  onMove,
}: {
  task: Task;
  column: SimpleKanbanColumnId;
  direction: 'previous' | 'next';
  icon: React.ReactNode;
  onMove: MoveTask;
}) {
  const label = SIMPLE_KANBAN_COLUMNS.find((candidate) => candidate.id === column)?.label ?? column;
  return (
    <button
      type="button"
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        void onMove(task.id, statusForSimpleKanbanColumn(column), direction);
      }}
      data-move-focus={direction}
      aria-label={`Move ${task.title} to ${label}`}
      title={`Move to ${label}`}
      className="text-subtle-foreground hover:bg-accent hover:text-foreground inline-flex size-11 items-center justify-center rounded-md transition-colors md:size-8"
    >
      {icon}
      <span className="sr-only">{direction} lane</span>
    </button>
  );
}
